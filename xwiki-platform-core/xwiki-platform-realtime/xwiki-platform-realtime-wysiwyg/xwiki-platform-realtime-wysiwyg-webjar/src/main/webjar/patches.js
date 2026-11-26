/*
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This is free software; you can redistribute it and/or modify it
 * under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation; either version 2.1 of
 * the License, or (at your option) any later version.
 *
 * This software is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with this software; if not, write to the Free
 * Software Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA
 * 02110-1301 USA, or see the FSF site: http://www.fsf.org.
 */
define('xwiki-realtime-wysiwyg-patches', [
  'xwiki-realtime-transformers',
  'hyper-json',
  'diff-dom',
  'json.sortify',
  'chainpad',
], function (
  /* jshint maxparams:false */
  Transformers, HyperJSON, DiffDOM, JSONSortify, ChainPad
) {
  'use strict';

  // Maximum number of text nodes that can be changed by a single incremental update. A remote typing burst changes
  // one or two text nodes; a larger number means that the change is not a simple text edit.
  const MAX_TEXT_CHANGES = 64;

  // How often (in number of incremental updates) the result is verified against a full serialization.
  const VERIFICATION_INTERVAL = 20;

  class Patches {

    // We can't use private fields currently because neither JSHit nor Closure Compiler support them.
    // See https://github.com/jshint/jshint/issues/3361
    // See https://github.com/google/closure-compiler/issues/2731

    /**
     * @param {Editor} editor the editor we want to patch
     */
    constructor(editor) {
      this._editor = editor;
      // Cached serialization of the edited content. Serializing the editor content (CKEditor#getData + DOMParser +
      // HyperJSON.fromDOM + JSONSortify) is expensive for large pages (tens of milliseconds), and the realtime
      // synchronization pipeline reads the content several times for each remote change. The cache is invalidated
      // whenever the editor content changes (locally or remotely), so it can safely be reused for read-only
      // operations (comparisons, merges, undo history snapshots).
      this._hyperJSONCache = null;
      // Incremental text channel (see the "增量文本通道" design doc). A remote change that only modifies text nodes is
      // applied directly to the corresponding DOM text nodes, without re-parsing the whole HyperJSON and diffing the
      // whole DOM. This is much faster and it allows applying remote changes while the user is composing an IME word,
      // as long as the composition itself is not touched.
      this._incrementalTextDisabled = false;
      this._incrementalTextApplies = 0;
      // Why the last incremental update was not applied (diagnostics, useful for the rollout telemetry).
      this._incrementalTextFailure = null;
      this._incrementalTextFailureDetail = null;
      this._filters = [
        change => {
          // Reject any change made directly to the root node (i.e. the editor content wrapper) because it may break the
          // editor (e.g. it may remove attributes or listeners required by the editor). Only its descendants are
          // allowed to be modified.
          if (change.node === this._editor.getContentWrapper() &&
              // Allow actions where change.node is actually the parent node where the chaange takes place.
              !['addElement', 'addTextElement', 'relocateGroup'].includes(change.diff.action)) {
            return true;
          }
        },
        ...this._editor.getFilters()
      ];
    }

    _createDiffDOM(options) {
      const diffDOM = new DiffDOM.DiffDOM({
        // We need fine grained diff (at attribute level) even for large content, in order to be able to properly patch
        // widgets (images, rendering macro calls).
        maxChildCount: false,

        // Form fields can appear normally only in the output of a rendering macro, which is ignored when computing the
        // changes (because macro output can depend on the current user).
        valueDiffing: false,

        preDiffApply: (change) => {
          if (this._filters.some(filter => filter(change))) {
            return true;
          }

          // addAttribute, modifyAttribute, removeAttribute: node is the owner element
          // modifyTextElement, modifyComment: node is the modified text or comment node
          // relocateGroup: node is the parent of the moved nodes
          // replaceElement, removeElement, removeTextElement: node is going to be removed
          if (['addAttribute', 'modifyAttribute', 'removeAttribute', 'modifyTextElement', 'modifyComment',
              'relocateGroup', 'replaceElement', 'removeElement', 'removeTextElement'].includes(change.diff.action)) {
            diffDOM._updatedNodes.add(change.node);
          }

          this._updateSelection(options.selection, change);
        },

        postDiffApply: (change) => {
          if (!change.newNode && ['addElement', 'replaceElement'].includes(change.diff.action)) {
            // Unfortunately DiffDOM doesn't set the new node when an element is added or replaced so we have to find it
            // ourselves.
            change.newNode = this._getNodeByPath(change.diff.route);
          }

          if (['addTextElement', 'addElement', 'replaceElement'].includes(change.diff.action)) {
            diffDOM._updatedNodes.add(change.newNode);
          }
        },

        ...options
      });

      const originalApply = DiffDOM.DiffDOM.prototype.apply;
      diffDOM.apply = function (...args) {
        // Reset the list of updated nodes before applying a patch.
        this._updatedNodes = new Set();

        const result = originalApply.apply(this, args);

        // Remove null and undefined values from the list of updated nodes.
        this._updatedNodes.delete(null);
        this._updatedNodes.delete(undefined);

        return result;
      };

      return diffDOM;
    }

    _updateSelection(selection, change) {
      const validSelection = selection.every(savedRange => savedRange.start && savedRange.end);
      if (!validSelection) {
        // The selection has been invalidated by a previous change.
        return;
      }
      for (const range of selection) {
        range.start = this._updateRangeBoundary(range.start, change.diff);
        if (range.collapsed) {
          range.end = range.start;
        } else {
          range.end = this._updateRangeBoundary(range.end, change.diff);
        }
      }
    }

    _updateRangeBoundary(boundary, diff) {
      switch (diff.action) {
        case 'addElement':
        case 'addTextElement':
          return this._updateRangeBoundaryOnNodeAdded(boundary, diff);

        case 'removeElement':
        case 'removeTextElement':
          return this._updateRangeBoundaryOnNodeRemoved(boundary, diff);

        case 'modifyTextElement':
        case 'replaceElement':
          return this._updateRangeBoundaryOnNodeReplaced(boundary, diff);

        case 'relocateGroup':
          return this._updateRangeBoundaryOnGroupRelocated(boundary, diff);
      }
    }

    _updateRangeBoundaryOnNodeAdded(boundary, diff) {
      const boundaryParentPath = boundary.slice(0, -1).join('/');
      const changeParentPath = diff.route.slice(0, -1);
      // Check if the change parent is an ancestor of the boundary.
      if (boundaryParentPath.startsWith(changeParentPath.join('/')) &&
          // And if the node is added before the boundary.
          diff.route.at(-1) <= boundary[changeParentPath.length]) {
        // Increment the boundary offset to account for the added node.
        boundary[changeParentPath.length]++;
      }
      return boundary;
    }

    _updateRangeBoundaryOnNodeRemoved(boundary, diff) {
      const boundaryParentPath = boundary.slice(0, -1).join('/');
      const changeParentPath = diff.route.slice(0, -1);
      // Check if the change parent is an ancestor of the boundary.
      if (boundaryParentPath.startsWith(changeParentPath.join('/'))) {
        const changeIndex = diff.route.at(-1);
        const boundaryIndex = boundary[changeParentPath.length];
        if (changeIndex < boundaryIndex) {
          // Decrement the boundary offset to account for the removed node.
          boundary[changeParentPath.length]--;
        } else if (changeIndex === boundaryIndex) {
          // The boundary is inside the removed node, so we can't restore it anymore. We can't simply place the
          // boundary before the removed node because that might not be a valid caret position (even if we can
          // technically place the caret there, the browser might not display the caret and might ignore the typed
          // text until the user clicks somewhere else in the content).
          return null;
        }
      }
      return boundary;
    }

    _updateRangeBoundaryOnNodeReplaced(boundary, diff) {
      const boundaryParentPath = boundary.slice(0, -1).join('/');
      const changePath = diff.route.join('/');
      if (diff.action === 'modifyTextElement') {
        // The boundary is inside the modified text node. Shift the boundary offset according to the text change
        // instead of invalidating the selection. The previous implementation invalidated the selection whenever the
        // remote change touched the text node before the caret, which happens for almost every remote edit when
        // multiple users type in the same paragraph. Invalidating the path-based selection forces the fallback to the
        // text-based selection, which is very expensive on large pages (it iterates the whole edited content and
        // computes a text diff). We only invalidate when the caret is inside the text that was removed / replaced,
        // because in that case there's no obvious position to preserve.
        if (boundaryParentPath === changePath) {
          const newOffset = this._getUpdatedTextOffset(boundary.at(-1), diff.oldValue, diff.newValue);
          if (newOffset === null) {
            return null;
          }
          boundary[boundary.length - 1] = newOffset;
        }
      } else if (boundaryParentPath.startsWith(changePath)) {
        // The boundary is inside the replaced node, so we invalidate the selection. We can't simply place the
        // boundary before the replaced node because that might not be a valid caret position (even if we can
        // technically place the caret there, the browser might not display the caret and might ignore the typed
        // text until the user clicks somewhere else in the content).
        return null;
      }
      return boundary;
    }

    /**
     * Update a text offset after the content of the text node changed, so that it points to the same logical position.
     *
     * @param {number} offset the offset before the text change
     * @param {string} oldValue the old text
     * @param {string} newValue the new text
     * @returns {number} the updated offset, or {@code null} if the offset is inside the removed / replaced text
     */
    _getUpdatedTextOffset(offset, oldValue, newValue) {
      let newOffset = offset;
      for (const op of ChainPad.Diff.diff(oldValue, newValue)) {
        const opEnd = op.offset + op.toRemove;
        if (opEnd < newOffset || (opEnd === newOffset && op.toRemove > 0)) {
          // The change is entirely before the boundary, so shift the boundary with the text.
          newOffset += op.toInsert.length - op.toRemove;
        } else if (op.offset < newOffset) {
          // The boundary is inside the removed / replaced text, so we can't know where to place the caret.
          return null;
        } else {
          // The change is after the boundary (or an insertion exactly at the boundary, in which case we keep the caret
          // before the inserted text). The operations are sorted, so we can stop here.
          break;
        }
      }
      // The offset can be outside the new text node if the DOM patch doesn't exactly match the text diff (e.g. because
      // the editor normalized the text node in the meantime). Clamp it to avoid an IndexSizeError when restoring the
      // selection.
      return Math.min(Math.max(newOffset, 0), newValue.length);
    }

    _updateRangeBoundaryOnGroupRelocated(boundary, diff) {
      const boundaryParentPath = boundary.slice(0, -1).join('/');
      const changePath = diff.route;
      // Check if the change target is an ancestor of the boundary.
      if (boundaryParentPath.startsWith(changePath.join('/'))) {
        const boundaryIndex = boundary[changePath.length];
        if (diff.from <= boundaryIndex && boundaryIndex < (diff.from + diff.groupLength)) {
          // The boundary is inside the relocated group, so we have to update its offset.
          if (diff.from < diff.to) {
            // Nodes are moved, along with the boundary, to the right, so we have to increment the boundary offset.
            boundary[changePath.length] += diff.to - (diff.from + diff.groupLength);
          } else {
            // Nodes are moved, along with the boundary, to the left, so we have to decrement the boundary offset.
            boundary[changePath.length] -= diff.from - diff.to;
          }
          boundary[changePath.length] += diff.to - (diff.from + diff.groupLength);
        } else if (diff.from < boundaryIndex && boundaryIndex < diff.to) {
          // Nodes are relocated from before the boundary to after it, so we have to decrement the boundary offset.
          boundary[changePath.length] -= diff.groupLength;
        } else if (diff.to <= boundaryIndex && boundaryIndex < diff.from) {
          // Nodes are relocated from after the boundary to before it, so we have to increment the boundary offset.
          boundary[changePath.length] += diff.groupLength;
        }
      }
      return boundary;
    }

    /**
     * Retrieve a node from the edited content, by its path.
     *
     * @param {Array[Number]} path a path in the content tree, where each step represents the index of a child of the
     *   previous node
     * @returns the node with the given path in the content tree
     */
    _getNodeByPath(path) {
      let node = this._editor.getContentWrapper();
      for (const index of path) {
        node = node.childNodes[index];
      }
      return node;
    }

    /**
     * Invalidate the cached serialization of the edited content. Must be called whenever the content of the editor
     * changes (including when a remote change is applied, and when the selection markers are added / removed).
     */
    invalidateCache() {
      this._hyperJSONCache = null;
    }

    /**
     * Cache the given serialization of the edited content. This is useful after applying a remote change, when the
     * content is known without having to serialize the DOM again.
     *
     * @param {string} hyperJSON the HyperJSON serialization of the current editor content
     */
    setCachedHyperJSON(hyperJSON) {
      this._hyperJSONCache = typeof hyperJSON === 'string' ? hyperJSON : null;
    }

    /**
     * @param {Object} [options] the options
     * @param {boolean} [options.force=false] {@code true} to bypass the cache and serialize the content again; the
     *   fresh value is not stored in the cache (use {@link #setCachedHyperJSON} for that)
     * @returns {string} the HyperJSON serialization of the synchronized editor content
     */
    getHyperJSON({force = false} = {}) {
      if (!force && this._hyperJSONCache !== null) {
        return this._hyperJSONCache;
      }
      const html = this._editor.getOutputHTML();
      let contentWrapper = this._parseHTML(html);
      // HyperJSON doesn't support comments, so we have to convert them to custom HTML elements.
      contentWrapper = this._protectComments(contentWrapper);
      const hyperJSON = JSONSortify(HyperJSON.fromDOM(contentWrapper));
      if (!force) {
        this._hyperJSONCache = hyperJSON;
      }
      return hyperJSON;
    }

    /**
     * @returns {boolean} {@code true} if the incremental text channel is enabled
     */
    isIncrementalTextEnabled() {
      return !this._incrementalTextDisabled && globalThis.REALTIME_INCREMENTAL_TEXT !== false;
    }

    /**
     * Apply a remote content change by only updating the text nodes that have changed. This avoids re-parsing the whole
     * HyperJSON, diffing the whole DOM and restoring the selection (which costs tens of milliseconds on large pages),
     * and it doesn't touch the text node the user may be currently composing, so the change can be applied without
     * pausing the real-time synchronization during an IME composition.
     *
     * The fast path is used only when the structure of the content is unchanged and the DOM of every modified text node
     * still matches the previous content. Otherwise the caller must fall back to the regular (full) update.
     *
     * @param {string} previousContent the content that the editor currently reflects (the last applied remote content)
     * @param {string} nextContent the new remote content
     * @returns {boolean} {@code true} if the change was applied
     */
    tryApplyTextOnlyChange(previousContent, nextContent) {
      const changes = this._getIncrementalChanges(previousContent, nextContent);
      if (!changes) {
        return false;
      }
      const targets = this._resolveTextTargets(changes);
      if (!targets) {
        this._incrementalTextFailure = 'dom-mismatch';
        return false;
      }
      this._incrementalTextFailure = null;
      targets.forEach(target => {
        target.node.nodeValue = target.newValue;
      });
      this._adjustSelectionForTextChanges(targets);
      // The editor content is now the new remote content.
      this._hyperJSONCache = nextContent;
      this._incrementalTextApplies++;
      this._verifyIncrementalText(nextContent);
      return true;
    }

    /**
     * Compute the text changes between the content that the editor currently reflects and the new remote content.
     *
     * @param {string} previousContent the content that the editor currently reflects
     * @param {string} nextContent the new remote content
     * @returns {Array<Object>|null} the text changes, or {@code null} if the fast path can't be used
     */
    _getIncrementalChanges(previousContent, nextContent) {
      if (!this.isIncrementalTextEnabled()) {
        this._incrementalTextFailure = 'disabled';
        return null;
      }
      if (typeof previousContent !== 'string' || typeof nextContent !== 'string' ||
        previousContent === nextContent) {
        this._incrementalTextFailure = 'no-base';
        return null;
      }
      let previousModel, nextModel;
      try {
        previousModel = JSON.parse(previousContent);
        nextModel = JSON.parse(nextContent);
      } catch (e) {
        this._incrementalTextFailure = 'invalid-content';
        return null;
      }
      const changes = [];
      if (!this._collectTextChanges(previousModel, nextModel, [], changes)) {
        this._incrementalTextFailure = 'structure-changed';
        return null;
      }
      if (!changes.length) {
        this._incrementalTextFailure = 'no-change';
        return null;
      }
      return changes;
    }

    /**
     * Resolve and validate the DOM text nodes corresponding to the given changes. Nothing is modified.
     *
     * @param {Array<Object>} changes the text changes
     * @returns {Array<Object>|null} the resolved targets, or {@code null} if the change can't be applied incrementally
     */
    _resolveTextTargets(changes) {
      const root = this._editor.getContentWrapper();
      if (!root) {
        return null;
      }
      const targets = [];
      for (const change of changes) {
        const node = change.path.reduce((parent, index) => parent?.childNodes?.[index], root);
        // The DOM must still match the content that we have applied for every modified text node: otherwise the editor
        // content has diverged (e.g. the user typed in it) and the regular update must be used.
        if (!node || node.nodeType !== Node.TEXT_NODE || node.nodeValue !== change.oldValue) {
          return null;
        }
        targets.push({node, oldValue: change.oldValue, newValue: change.newValue});
      }
      return targets;
    }

    /**
     * Collect the text node changes between two content models.
     *
     * @param {Object} previous the previous content model
     * @param {Object} next the new content model
     * @param {Array<number>} path the path of the current node
     * @param {Array<Object>} changes the list of changes found so far
     * @returns {boolean} {@code false} if the content structure changed (in which case the fast path can't be used)
     */
    _collectTextChanges(previous, next, path, changes) {
      if (typeof previous === 'string' || typeof next === 'string') {
        return this._collectTextLeafChange(previous, next, path, changes);
      }
      if (!this._hasSameStructure(previous, next)) {
        this._incrementalTextFailureDetail = this._describeStructureDifference(previous, next, path);
        return false;
      }
      return previous[2].every((child, index) =>
        this._collectTextChanges(child, next[2][index], [...path, index], changes));
    }

    /**
     * Describe the first structural difference, for diagnostics.
     *
     * @param {Object} previous the previous content model node
     * @param {Object} next the new content model node
     * @param {Array<number>} path the path of the node
     * @returns {string} a short description of the difference
     */
    _describeStructureDifference(previous, next, path) {
      const describe = node => Array.isArray(node) ?
        `${node[0]}[${Array.isArray(node[2]) ? node[2].length : '?'}]` : typeof node;
      return `${path.join('/')}: ${describe(previous)} != ${describe(next)}`;
    }

    /**
     * @param {Object} previous the previous content model node
     * @param {Object} next the new content model node
     * @returns {boolean} {@code true} if the two nodes have the same tag, attributes and number of children
     */
    _hasSameStructure(previous, next) {
      if (!Array.isArray(previous) || !Array.isArray(next) || previous.length !== next.length) {
        return false;
      }
      const previousChildren = previous[2];
      const nextChildren = next[2];
      return previous[0] === next[0] && this._sameAttributes(previous[1], next[1]) &&
        Array.isArray(previousChildren) && Array.isArray(nextChildren) &&
        previousChildren.length === nextChildren.length;
    }

    /**
     * @param {Object} previous the previous text node
     * @param {Object} next the new text node
     * @param {Array<number>} path the path of the text node
     * @param {Array<Object>} changes the list of changes found so far
     * @returns {boolean} {@code false} if the change can't be applied incrementally
     */
    _collectTextLeafChange(previous, next, path, changes) {
      if (typeof previous !== 'string' || typeof next !== 'string') {
        return false;
      }
      if (previous === next) {
        return true;
      }
      changes.push({path, oldValue: previous, newValue: next});
      return changes.length <= MAX_TEXT_CHANGES;
    }

    /**
     * @param {Object} previous the previous attributes
     * @param {Object} next the new attributes
     * @returns {boolean} {@code true} if the attributes are the same
     */
    _sameAttributes(previous, next) {
      if (previous === next) {
        return true;
      }
      if (!previous || !next || typeof previous !== 'object' || typeof next !== 'object') {
        return false;
      }
      const previousKeys = Object.keys(previous);
      const nextKeys = Object.keys(next);
      return previousKeys.length === nextKeys.length && previousKeys.every(key => previous[key] === next[key]);
    }

    /**
     * Move the caret / selection with the text changes, so that it stays at the same logical position.
     *
     * @param {Element} root the content wrapper
     * @param {Array<Object>} targets the text nodes that have been updated
     */
    _adjustSelectionForTextChanges(targets) {
      const document = targets[0]?.node?.ownerDocument;
      const selection = document?.getSelection?.();
      if (!selection || !selection.rangeCount) {
        return;
      }
      const targetsByNode = new Map(targets.map(target => [target.node, target]));
      for (let i = 0; i < selection.rangeCount; i++) {
        this._adjustRange(selection.getRangeAt(i), targetsByNode);
      }
    }

    /**
     * @param {Range} range the range to adjust
     * @param {Map} targetsByNode the updated text nodes
     */
    _adjustRange(range, targetsByNode) {
      const start = this._adjustBoundary(range.startContainer, range.startOffset, targetsByNode);
      const end = this._adjustBoundary(range.endContainer, range.endOffset, targetsByNode);
      if (!start && !end) {
        return;
      }
      try {
        range.setStart(start?.node || range.startContainer, start?.offset ?? range.startOffset);
        range.setEnd(end?.node || range.endContainer, end?.offset ?? range.endOffset);
      } catch (e) {
        // The range is not valid anymore (e.g. the selection is not inside the edited content); leave it untouched.
      }
    }

    /**
     * @param {Node} container the boundary container
     * @param {number} offset the boundary offset
     * @param {Map} targetsByNode the updated text nodes
     * @returns {Object|null} the new boundary, or {@code null} if the boundary is not affected
     */
    _adjustBoundary(container, offset, targetsByNode) {
      const target = targetsByNode.get(container);
      if (!target) {
        return null;
      }
      const newOffset = this._getUpdatedTextOffset(offset, target.oldValue, target.newValue);
      return {node: container, offset: newOffset === null ? Math.min(offset, target.newValue.length) : newOffset};
    }

    /**
     * Periodically verify that the incremental update matches a full serialization, and disable the incremental path
     * for the current session if it doesn't (the regular path is used from then on).
     *
     * @param {string} expectedContent the content that the editor should contain
     */
    _verifyIncrementalText(expectedContent) {
      if (this._incrementalTextApplies % VERIFICATION_INTERVAL !== 0) {
        return;
      }
      if (typeof this.isComposing === 'function' && this.isComposing()) {
        // The DOM contains the on-going composition, which is not part of the content that we have applied, so a full
        // serialization would never match; the next verification (or the one triggered when the composition ends) will
        // cover these updates.
        return;
      }
      const actualContent = this.getHyperJSON({force: true});
      if (actualContent !== expectedContent) {
        console.warn('The incremental text update produced a content that differs from the full serialization. ' +
          'Disabling the incremental text channel for this session.', {
            expected: expectedContent.length,
            actual: actualContent.length
          });
        this._incrementalTextDisabled = true;
        this.invalidateCache();
      }
    }

    /**
     * Update the editor content without affecting its caret / selection.
     * 
     * @param {string} remoteHyperJSON the new content (usually the result of a remote change), serialized as HyperJSON
     * @param {boolean} propagate true when the new content should be propagated to coeditors
     */
    async setHyperJSON(remoteHyperJSON, propagate) {
      const localHyperJSON = this.getHyperJSON();
      // Avoid processing the remote HyperJSON, computing the DOM diff (which is not necessarily empty if the HyperJSON
      // is the same because you can always have some BR tag or some DOM attribute added by the browser and which are
      // not serialized in the HyperJSON), saving the selection, applying the DOM patch and restoring the selection, if
      // there is no actual change.
      if (remoteHyperJSON === localHyperJSON) {
        return;
      }

      let contentWrapper = this._hyperJSONToDOM(remoteHyperJSON);
      // HyperJSON doesn't support comments, so we had to convert them to custom HTML elements. Let's restore them.
      contentWrapper = this._restoreComments(contentWrapper);
      const inputHTML = contentWrapper.innerHTML;
      await this.setHTML(inputHTML, propagate);
      // The applied content is not necessarily serialized exactly as the remote HyperJSON (the editor can normalize
      // the DOM), so the caller has to cache the actual local content after the update (see #setCachedHyperJSON).
      this.invalidateCache();
    }

    /**
     * Update the editor content without affecting its caret / selection.
     * 
     * @param {string} html the new HTML content; we expect this to be the result of rendering the wiki syntax to HTML
     * @param {boolean} propagate true when the new content should be propagated to coeditors
     */
    async setHTML(html, propagate) {
      // The content is about to change, so any cached serialization is stale.
      this.invalidateCache();
      const contentWrapper = this._editor.parseInputHTML(html);
      // Content update is asynchronous because it requires server-side rendering sometimes (e.g. when macro parameters
      // have changed).
      await this._updateContent(contentWrapper, propagate);
      this.invalidateCache();
    }

    /**
     * @param {string} html the HTML string to parse (we expected this to be the output of the editor)
     * @returns {Element} the body element of the HTML document created from the given HTML string
     */
    _parseHTML(html) {
      return new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body;
    }

    /**
     * HyperJSON doesn't support comments, so we have to convert them to custom HTML elements.
     *
     * @param {Node} root the DOM subtree where to look for comment nodes to protect
     * @returns {Node} the given root node with the comments protected (replaced by a custom HTML element)
     */
    _protectComments(root) {
      const treeWalker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
      const comments = [];
      while (treeWalker.nextNode()) {
        comments.push(treeWalker.currentNode);
      }
      for (const comment of comments) {
        const commentElement = root.ownerDocument.createElement('xwiki-comment');
        commentElement.setAttribute('value', comment.data);
        comment.replaceWith(commentElement);
      }
      return root;
    }

    /**
     * HyperJSON doesn't support comments, so we have to convert the custom HTML elements back to comments.
     *
     * @param {Node} root the DOM subtree where to look for protected comments to restore
     * @returns {Node} the given root node with the protected comments restored (replaced by a actual comment node)
     */
    _restoreComments(root) {
      for (const commentElement of root.querySelectorAll('xwiki-comment')) {
        const comment = root.ownerDocument.createComment(commentElement.getAttribute('value'));
        commentElement.replaceWith(comment);
      }
      return root;
    }

    /**
     * @param {string} hyperJSON the HyperJSON string to convert to a DOM node
     * @returns {Node} the DOM subtree corresponding to the given HyperJSON string
     */
    _hyperJSONToDOM(hyperJSON) {
      const parsedHyperJSON = JSON.parse(hyperJSON);
      return HyperJSON.toDOM(parsedHyperJSON);
    }

    /**
     * Update the editor content without affecting its caret / selection.
     *
     * @param {Node} newContent the new content to set, as a DOM node
     * @param {boolean} propagate true when the new content should be propagated to coeditors
     */
    async _updateContent(newContent, propagate) {
      let selection = this._saveSelection();

      await this._editor.updateContent(oldContent => {
        selection = this._savePathBasedSelection(selection);

        const diffDOM = this._createDiffDOM({
          // New (added) nodes must be created using the current DOM document, where they will be inserted.
          document: oldContent.ownerDocument,
          // Update or invalidate the selection while applying the patch.
          selection
        });

        // We have to call nodeToObj ourselves because the compared DOM elements are from different documents.
        const patch = diffDOM.diff(
          DiffDOM.nodeToObj(oldContent, diffDOM.options),
          DiffDOM.nodeToObj(newContent, diffDOM.options)
        );

        diffDOM.apply(oldContent, patch);
        selection = this._restorePathBasedSelection(selection);

        return diffDOM._updatedNodes;
      }, propagate);

      // Restoring the selection is a DOM mutation. If the user started composing while the remote change was being
      // applied (possible when the editor had to refresh macro output asynchronously), touching the selection would
      // cancel the composition and commit the raw pinyin. Skip the restore in that case; the browser keeps the caret
      // in the composition text, which is the position the user expects.
      if (typeof this.isComposing !== 'function' || !this.isComposing()) {
        this._restoreSelection(selection);
      } else {
        this.onSelectionRestoreSkipped?.();
      }
    }

    /**
     * Creates a non-live version of the current selection, that later can be used to save the path-based selection.
     *
     * @returns {Array[Object]} an array of objects (ranges) that represent the current selection in the edited content
     */
    _saveSelection() {
      if (this._editor.isReadOnly()) {
        // Let the code that put the editor in read-only mode handle the selection restore.
        return [];
      }

      // We also save the selection relative to the text content (ignoring the HTML structure), as a backup in case the
      // remote patch invalidates the saved selection paths.
      this._editor.saveSelection();

      // The DOM Selection / Range objects are live (they get updated when the DOM is modified, but the outcome is not
      // always what the user expects) so there's no point in keeping references to them. Instead we extract the
      // information we need.
      return this._editor.getSelection().map(range => ({
        collapsed: range.collapsed,
        reversed: range.reversed,
        startContainer: range.startContainer,
        startOffset: range.startOffset,
        startBefore: this._getNodeAfter(range.startContainer, range.startOffset),
        startAfter: this._getNodeBefore(range.startContainer, range.startOffset),
        endContainer: range.endContainer,
        endOffset: range.endOffset,
        endBefore: this._getNodeAfter(range.endContainer, range.endOffset),
        endAfter: this._getNodeBefore(range.endContainer, range.endOffset),
      }));
    }

    _getNodeBefore(container, offset) {
      // This returns null if the container is a text node.
      return container?.childNodes[offset - 1];
    }

    _getNodeAfter(container, offset) {
      // This returns null if the container is a text node.
      return container?.childNodes[offset];
    }

    /**
     * Saves the current selection, before applying a remote patch, in order to be able to restore it afterwards. We
     * can't save it as is because it relies on node references which may become stale after the remote patch is applied
     * (nodes can be removed or repurposed by DiffDOM). Instead we save the path from the root of the edited content to
     * the node holding the selection boundary, identifying each ancestor by its node index.
     *
     * @returns {Array[Object]} an array of objects (ranges) that could be used to restore the selection
     */
    _savePathBasedSelection(selection) {
      selection = selection.map(this._savePathBasedRange.bind(this));
      return selection;
    }

    _savePathBasedRange(range) {
      const savedRange = {
        collapsed: range.collapsed,
        reversed: range.reversed,
        start: this._getRangeBoundaryPath(range.startContainer, range.startOffset, range.startBefore, range.startAfter)
      };
      if (range.collapsed) {
        savedRange.end = savedRange.start;
      } else {
        savedRange.end = this._getRangeBoundaryPath(range.endContainer, range.endOffset, range.endBefore,
          range.endAfter);
      }
      return savedRange;
    }

    _getRangeBoundaryPath(container, offset, beforeNode, afterNode) {
      if (container.isConnected) {
        // Fallthrough: the container is still in the DOM, we can use it to compute the path.
      } else if (beforeNode?.isConnected) {
        // The original container was removed but the node before the boundary is still in the DOM.
        container = beforeNode.parentNode;
        offset = this._getNodeIndex(beforeNode);
      } else if (afterNode?.isConnected) {
        // The original container and the node before the boundary were removed but the node after the boundary is still
        // available.
        container = afterNode.parentNode;
        offset = this._getNodeIndex(afterNode) + 1;
      } else {
        // The range boundary is not in the DOM anymore, so we can't compute its path.
        return null;
      }

      const path = this._getNodePath(container);
      return path && [...path, offset];
    }

    /**
     * Compute the path of the given DOM node within the edited content.
     *
     * @param {Node} node the node for which to compute the path
     * @returns {Array[Number]} the path of the given node in the DOM tree, each path item representing the node index
     *   at that level
     */
    _getNodePath(node) {
      const path = [];
      while (node?.parentNode && node !== this._editor.getContentWrapper()) {
        path.push(this._getNodeIndex(node));
        node = node.parentNode;
      }
      // We return the computed path only if the node is part of the edited content.
      if (node === this._editor.getContentWrapper()) {
        // Reverse the path because we built it starting from the node and going up to the content wrapper.
        return path.reverse();
      }
    }

    _getNodeIndex(node) {
      return Array.from(node.parentNode.childNodes).indexOf(node);
    }

    _restorePathBasedSelection(selection) {
      return selection.map(this._restorePathBasedRange.bind(this));
    }

    _restorePathBasedRange(savedRange) {
      const range = {reversed: savedRange.reversed};
      if (savedRange.start && savedRange.end) {
        range.collapsed = savedRange.start.join('/') === savedRange.end.join('/');
        range.startContainer = this._getNodeByPath(savedRange.start.slice(0, -1));
        range.startOffset = savedRange.start.at(-1);
        range.startBefore = this._getNodeAfter(range.startContainer, range.startOffset);
        range.startAfter = this._getNodeBefore(range.startContainer, range.startOffset);
        if (range.collapsed) {
          range.endContainer = range.startContainer;
          range.endOffset = range.startOffset;
          range.endBefore = range.startBefore;
          range.endAfter = range.startAfter;
        } else {
          range.endContainer = this._getNodeByPath(savedRange.end.slice(0, -1));
          range.endOffset = savedRange.end.at(-1);
          range.endBefore = this._getNodeAfter(range.endContainer, range.endOffset);
          range.endAfter = this._getNodeBefore(range.endContainer, range.endOffset);
        }
      }
      return range;
    }

    /**
     * Tries to restore the given selection, if it wasn't invalidated by the remote patch, or the text-based
     * selection otherwise.
     *
     * @param {Array[Object]} selection an array of objects (ranges) that can be used to restore the selection
     */
    _restoreSelection(selection) {
      if (!selection?.length) {
        // The selection was not saved (e.g. because the editor was read-only), so we don't try to restore it.
        return;
      }
      let ranges = selection.map(this._restoreRange.bind(this));
      if (ranges.includes(undefined)) {
        // Some of the selection ranges have been invalidated by the remote patch. We invalidate the entire selection
        // and restore the text-based selection instead.
        ranges = null;
        console.debug('Restoring the text-based selection.');
      }
      this._editor.restoreSelection(ranges);
    }

    _restoreRange(savedRange) {
      const start = this._clampRangeBoundary(this._getRangeBoundary(savedRange.startContainer, savedRange.startOffset,
        savedRange.startBefore, savedRange.startAfter));
      const end = savedRange.collapsed ? start : this._clampRangeBoundary(
        this._getRangeBoundary(savedRange.endContainer, savedRange.endOffset, savedRange.endBefore,
          savedRange.endAfter));
      if (start && end) {
        const range = this._editor.getContentWrapper().ownerDocument.createRange();
        range.reversed = savedRange.reversed;
        range.setStart(...start);
        range.setEnd(...end);
        return range;
      }
    }

    /**
     * Clamp a range boundary to the valid offsets of its container. The path-based selection can become slightly out of
     * sync with the DOM when the editor normalizes the content while a remote patch is applied; without this guard,
     * applying the selection would throw an IndexSizeError and leave the editor without a caret.
     *
     * @param {Array} boundary a pair of [container, offset]
     * @returns {Array} the clamped boundary
     */
    _clampRangeBoundary(boundary) {
      if (!boundary) {
        return boundary;
      }
      const [container, offset] = boundary;
      const isTextNode = container.nodeType === Node.TEXT_NODE || container.nodeType === Node.COMMENT_NODE;
      const maxOffset = isTextNode ? container.length : container.childNodes.length;
      return [container, Math.min(Math.max(offset, 0), maxOffset)];
    }

    _getRangeBoundary(container, offset, beforeNode, afterNode) {
      if (container?.isConnected) {
        return [container, offset];
      } else if (beforeNode?.isConnected) {
        return [beforeNode.parentNode, this._getNodeIndex(beforeNode)];
      } else if (afterNode?.isConnected) {
        return [afterNode.parentNode, this._getNodeIndex(afterNode) + 1];
      }
    }

    /**
     * Transform the local changes (from the current version) so that they can be rebased on top of the remote changes
     * (from the next version), producing the merged version.
     *
     * @param {string} previous the common ancestor between the current version and the next version of the content
     * @param {string} next the next version of the content, usually the previous version plus the remote changes
     * @param {string} current the current version of the content, usually the previous version plus the local changes
     * @returns {string} the merged version of the content, where local changes have been rebased on top of the remote
     *   changes
     */
    static merge(previous, next, current) {
      // Determine the local and remote changes (operations).
      const localOperations = ChainPad.Diff.diff(previous, current);
      const remoteOperations = ChainPad.Diff.diff(previous, next);
      // Transform the local operations so that we can apply them on top of the remote content (next).
      const updatedLocalOperations = Transformers.RebaseNaiveJSONTransformer(localOperations, remoteOperations,
        previous);
      // Apply the updated operations to the remote content in order to perform the 3-way merge (rebase).
      const merged = ChainPad.Operation.applyMulti(updatedLocalOperations, next);
      return merged;
    }
  }

  return Patches;
});
