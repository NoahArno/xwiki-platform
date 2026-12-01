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
define('xwiki-realtime-saver', [
  'jquery',
  'chainpad',
  'chainpad-netflux',
  'json.sortify',
  'xwiki-realtime-crypto',
  'xwiki-realtime-document',
  'xwiki-l10n!xwiki-realtime-messages'
], function(
  /* jshint maxparams:false */
  $, ChainPad, ChainPadNetflux, jsonSortify, Crypto, xwikiDocument, Messages
) {
  'use strict';

  function warn(...args) {
    log('warn', ...args);
  }

  function debug(...args) {
    log('debug', ...args);
  }

  function log(level, ...args) {
    console[level]('[Saver] ', ...args);
  }

  // The interval between two consecutive saves (when the content is modified). Using a slightly different value for
  // each client may help reduce the chances of conflicts.
  const SAVE_INTERVAL = 60000 + Math.random() * 6000;

  // How long to wait after broadcasting the intention to save, before actually saving the content. This helps reduce
  // the chances of concurrent saves (which often lead to merge conflicts).
  const SAVE_DELAY = 1000;

  // How many times a manual save is retried when the editor is not ready to submit its content (e.g. the user is in the
  // middle of an IME composition, or a remote change is still being applied). The content is never dropped: the save is
  // postponed and retried, and the user is notified when we give up.
  const MAX_MANUAL_SAVE_RETRIES = 3;

  // How long to wait before retrying a postponed manual save.
  const MANUAL_SAVE_RETRY_DELAY = 1000;

  // How long to wait before retrying a postponed auto-save. The auto-save is only (re)scheduled when the content is
  // modified, so without an explicit retry the content would stay unsaved until the user types again.
  const AUTO_SAVE_RETRY_DELAY = 5000;

  // How often the pending document version is re-checked while waiting for the content channel to receive the saved
  // content.
  const VERSION_CHECK_INTERVAL = 500;

  // The maximum number of content channel blocks we walk back when checking if we have received the content that was
  // saved by another client. The check is cached per (revision, head) pair so this walk is done only when the content
  // channel advances.
  const MAX_CONTENT_CHANNEL_WALK = 5000;

  // How long we keep waiting for the content channel to deliver the content of a saved version before giving up. We
  // never advance the previous version without this confirmation: if we did, the server would skip its merge conflict
  // detection and the next save could silently overwrite changes that we haven't received. Giving up means that the
  // next save will rely on the server-side 3-way merge, which is safe (it can show a conflict modal, but never loses
  // data silently).
  const VERSION_CONFIRMATION_TIMEOUT = 60000;

  // How long to wait before re-checking the pending version when the content hasn't been received yet. The delay grows
  // up to VERSION_CHECK_MAX_INTERVAL to avoid polling too often on a stalled content channel.
  const VERSION_CHECK_MAX_INTERVAL = 5000;

  // Grace period used when the client that saved the content didn't advertise the content revision (older version).
  const VERSION_LEGACY_DELAY = 600;

  /**
   * Generic auto-saver that keeps track of local update count and schedules saves when the content is modified.
   */
  class GenericSaver {
    constructor() {
      // The state of this saver instance, that gets pushed to the other clients.
      this._state = {
        // The number of local changes since this saver was created. This is used to determine if there are unsaved
        // local changes.
        updateCount: 0,

        // The number of changes for each client that were last saved by this saver.
        savedUpdateCount: {},

        // Whether there are unsaved local changes. This is deterimned by comparing the local update count with the
        // saved updated count of all clients.
        dirty: false,

        // Whether this saver is currently saving the content. A value greater than 0 means the saver is currently
        // attempting to save with that priority. Depending on the saver implementation, manual save may have for
        // instance higher priority than autosave.
        saving: 0,
      };
    }

    /**
     * Called each time the edited content is modified locally.
     */
    contentModifiedLocally() {
      this._state.updateCount++;
      this._updateState(true);
      this._scheduleSave();
    }

    isDirty() {
      return this._state.dirty;
    }

    _scheduleSave(delay) {
      // Cancel the previous scheduled save.
      clearTimeout(this._saveTimer);
      if (delay) {
        // Explicit retry delay (e.g. the auto-save was postponed because the content was not ready to be submitted).
        this._saveTimer = setTimeout(this._maybeSave.bind(this), delay);
        return;
      }
      if (!this._dirtyTimestamp || Date.now() - this._dirtyTimestamp < SAVE_INTERVAL) {
        this._saveTimer = setTimeout(this._maybeSave.bind(this), SAVE_INTERVAL);
      } else {
        // Save right away because too much time has passed since the last time the content became dirty.
        this._maybeSave();
      }
    }

    _updateState(push, immediate) {
      const wasDirty = this._state.dirty;
      this._state.dirty =
        // The content can't be dirty if there are no local changes.
        this._state.updateCount > 0 &&
        // Check if there is a client that has saved all our local changes.
        !this._someState(state => state.savedUpdateCount[this._getClientId()] >= this._state.updateCount);
      if (wasDirty !== this._state.dirty) {
        // Dirty state changed.
        if (wasDirty) {
          // Notify immediately that the content is clean, otherwise, if the user saving the content is not the one that
          // made the changes, the save status will remain dirty after the save success notification.
          push = immediate = true;
        } else {
          // Remember the last time when the content became dirty in order to be able to save immediately when the save
          // interval is reached (even if the user is still making changes).
          this._dirtyTimestamp = Date.now();
        }
      } else if (this._isSomeoneSaving()) {
        // Avoid auto-saving more often than the SAVE_INTERVAL. It's possible that the SAVE_INTERVAL is reached for
        // multiple users that are editing at the same time. In this case the auto-save should be triggered for only one
        // of them. For the others the auto-save should be delayed until the SAVE_INTERVAL is reached again.
        delete this._dirtyTimestamp;
      }
      if (push) {
        // Push the state of this saver to the other clients.
        this._pushState(immediate);
      }
    }

    _getClientId() {
      // Must be implemented by subclasses.
      return '';
    }

    async _pushState(immediate) {
      // Must be implemented by subclasses.
    }

    _maybeSave() {
      if (!this._isSomeoneSaving() && this._isSomeoneDirty()) {
        this._save();
      }
    }

    _isSomeoneSaving() {
      return this._someState(state => state.saving && this._isConnected(state));
    }

    _isSomeoneDirty() {
      return this._someState(state => state.dirty && this._isConnected(state));
    }

    _someState(predicate) {
      return Object.values(this._getStates()).some(state => predicate(state));
    }

    _getStates() {
      // Must be implemented by subclasses.
      return {};
    }

    _getConnectedStates() {
      return Object.fromEntries(Object.entries(this._getStates())
        .filter(([clientId, state]) => this._isConnected(state)));
    }

    _isConnected(state) {
      // Must be overridden by subclasses to indicate if the user associated with the given state is connected to the
      // realtime editing session.
      return true;
    }

    async _save(options) {
      options = options || {};

      if (this._state.saving) {
        // A save is already in progress. Don't drop the user's request and don't let the native save bypass the saver:
        // queue it and run it once the current save completes.
        this._queueSaveWhileSaving(options);
        return;
      }

      // A new save request supersedes any pending retry.
      this._clearRetry();

      this._state.saving = this._getSavePriority(options);
      // Let the others know immediately that we are saving, in order to reduce concurrent saves.
      this._updateState(true, true);

      try {
        await this._runSave(options);
      } catch (error) {
        warn("Failed to save.", error);
      } finally {
        // Always release the save lock, otherwise a single unexpected error would prevent all the subsequent saves.
        this._finishSave();
      }
    }

    async _runSave(options) {
      if (options.force) {
        // We already waited for the elected client to save our changes; submit the form ourselves (a no-op save if our
        // content was already persisted) so that the save button behaves as expected.
        await this._trySubmit(options);
        return;
      }
      const savingClientId = await this._getSavingClientId();
      if (savingClientId === this._getClientId()) {
        await this._trySubmit(options);
      } else {
        this._retryLostElection(options);
      }
    }

    /**
     * Another client won the save election. Its save includes our changes, but our user is waiting for the save button
     * to take effect (e.g. the page is expected to leave the edit mode). Wait for the elected client to finish, then
     * submit the form ourselves. The delay is randomized to avoid colliding again with the other clients that lost the
     * election.
     */
    _retryLostElection(options) {
      if (!options.button) {
        return;
      }
      if (!options.waitedForElection) {
        this._scheduleRetry({...options, waitedForElection: true},
          MANUAL_SAVE_RETRY_DELAY + 1000 + Math.random() * 1500);
        return;
      }
      this._scheduleRetry({...options, force: true}, MANUAL_SAVE_RETRY_DELAY);
    }

    _queueSaveWhileSaving(options) {
      if (options.button) {
        this._pendingSave = options;
        this._notifySaveQueued();
      }
    }

    async _trySubmit(options) {
      // Give the editor a chance to synchronize its content with the realtime session before saving. Submitting a stale
      // content (e.g. while the realtime sync is paused during an IME composition) would silently overwrite the changes
      // made by the other collaborators.
      if (await this._beforeSubmit(options) === false) {
        this._postponeSave(options);
        return false;
      }
      // Remember the revision of the content channel that corresponds to the content we are about to submit, so that
      // the other clients can check (causally, by looking at the content channel, instead of waiting for a fixed delay)
      // that they have received this content before telling the server that they have seen the new version.
      this._lastSubmittedContentRevision = this._getContentRevision();
      const savedUpdateCount = this._getUpdateCounts();
      debug("Saving ", savedUpdateCount);

      try {
        await this._submit(options);
        this._state.savedUpdateCount = savedUpdateCount;
        // Always (re)set the revision: keeping the revision of a previous save would let the other clients advance the
        // version without having received the content of this save.
        this._state.contentRevision = this._lastSubmittedContentRevision || null;
      } catch (error) {
        warn("Failed to save.", error);
      }
      return true;
    }

    /**
     * The content is not ready to be submitted (e.g. the user is composing an IME word). Never drop the request: retry
     * it for manual saves and re-schedule the auto-save, otherwise the changes would stay unsaved until the user types
     * again.
     *
     * @param {Object} options the save options
     */
    _postponeSave(options) {
      if (options.button) {
        const retries = options.retries || 0;
        if (retries < MAX_MANUAL_SAVE_RETRIES) {
          this._notifySavePostponed(retries + 1);
          this._scheduleRetry({...options, retries: retries + 1}, MANUAL_SAVE_RETRY_DELAY);
          return;
        }
        // Give up but tell the user explicitly: pretending that the save succeeded would make them leave the page
        // thinking that their changes were persisted.
        this._notifySaveFailed();
        return;
      }
      // Auto-save: try again later. The content is still marked as dirty so the save status stays accurate.
      this._scheduleSave(AUTO_SAVE_RETRY_DELAY);
    }

    _scheduleRetry(options, delay) {
      this._clearRetry();
      this._retryTimer = setTimeout(() => {
        this._retryTimer = null;
        this._save(options);
      }, delay);
    }

    _clearRetry() {
      if (this._retryTimer) {
        clearTimeout(this._retryTimer);
        this._retryTimer = null;
      }
    }

    _notifySavePostponed(attempt) {
      if (typeof this._config.onSavePostponed === 'function') {
        this._config.onSavePostponed({attempt, maxAttempts: MAX_MANUAL_SAVE_RETRIES});
      }
    }

    _notifySaveFailed() {
      if (typeof this._config.onSaveFailed === 'function') {
        this._config.onSaveFailed();
      }
    }

    /**
     * Warn the user, without blocking the editor, that the server had to resolve some conflicting changes by itself.
     */
    _notifyAutoMergedConflicts() {
      if (!globalThis.XWiki?.widgets?.Notification || !Messages?.autoMergedConflicts) {
        debug('Conflicts were auto-merged on save.');
        return;
      }
      // eslint-disable-next-line no-new
      new XWiki.widgets.Notification(Messages.autoMergedConflicts, 'warning', {inactive: false, duration: 8});
    }

    /**
     * @returns {Object} the ChainPad instance that synchronizes the edited content (not the saver state)
     */
    _getContentChainpad() {
      try {
        return typeof this._config.getContentChainpad === 'function' ? this._config.getContentChainpad() : null;
      } catch (e) {
        return null;
      }
    }

    /**
     * @returns {string|null} the hash of the block that represents the current content of the content channel
     */
    _getContentRevision() {
      const chainpad = this._getContentChainpad();
      try {
        return chainpad?.getAuthBlock?.()?.hashOf || null;
      } catch (e) {
        return null;
      }
    }

    /**
     * Check if the content channel contains the given revision. When it does, we are guaranteed to have received all
     * the changes that were included in the saved content, because ChainPad applies the patches in order (a block that
     * is an ancestor of the head has necessarily been applied).
     *
     * Note that we don't use ChainPad#getBlockForHash() because it also returns blocks that were received out of
     * order and not yet applied.
     *
     * @param {string} revision the hash of the content channel block to look for
     * @returns {boolean} {@code true} if the given content revision has been received and applied
     */
    _hasContentRevision(revision) {
      const chainpad = this._getContentChainpad();
      if (!revision || !chainpad || typeof chainpad.getAuthBlock !== 'function') {
        return false;
      }
      try {
        const head = chainpad.getAuthBlock();
        if (!head) {
          return false;
        }
        // Walking the chain is expensive on large documents (thousands of blocks); cache the result as long as the head
        // of the content channel doesn't change.
        const check = this._revisionCheck;
        if (check && check.revision === revision && check.headHash === head.hashOf) {
          return check.result;
        }
        const result = this._isBlockInChain(head, revision);
        this._revisionCheck = {revision, headHash: head.hashOf, result};
        return result;
      } catch (e) {
        console.warn('[Saver] Failed to check the content revision.', e);
        return false;
      }
    }

    /**
     * Walk the content channel chain backwards looking for the given block hash.
     *
     * @param {Object} head the head block of the content channel
     * @param {string} revision the hash of the block to look for
     * @returns {boolean} {@code true} if the block is an ancestor of the head
     */
    _isBlockInChain(head, revision) {
      let block = head;
      let remaining = MAX_CONTENT_CHANNEL_WALK;
      while (block && remaining-- > 0) {
        if (block.hashOf === revision) {
          return true;
        }
        block = block.getParent();
      }
      return false;
    }

    _finishSave() {
      this._state.saving = 0;
      // Propagate the state immediately after a successful save because the user may leave the edit mode and this will
      // close the WebSocket connection.
      this._updateState(true, true);
      this._runPendingSave();
    }

    /**
     * Run the save request that was queued while another save was in progress (e.g. the user pressed Ctrl+S twice).
     */
    _runPendingSave() {
      const pendingSave = this._pendingSave;
      this._pendingSave = null;
      if (pendingSave) {
        setTimeout(() => this._save(pendingSave), 0);
      }
    }

    _notifySaveQueued() {
      if (typeof this._config.onSaveQueued === 'function') {
        this._config.onSaveQueued();
      }
    }

    _getSavePriority() {
      // By default all clients have the same priority when saving. Subclasses may override this method to give higher
      // priority to manual saves, for instance (i.e. when the user clicks on the same button).
      return 1;
    }

    /**
     * The autosave can be triggered on multiple clients at the same time (i.e. multiple clients can set their own
     * saving flag before they received the saving flag from the other clients). This method is used to determine which
     * client should save the content in this case. By default the client with the highest save priority and the lowest
     * id (in alphabetical order) wins.
     *
     * @returns the id of the client that should save the content
     */
    _getSavingClientId() {
      return new Promise(resolve => {
        setTimeout(() => {
          // Initialize with minimum save priority.
          let savePriority = 1, savingClientId;
          for (const [clientId, state] of Object.entries(this._getConnectedStates())) {
            if (state.saving > savePriority || (state.saving === savePriority &&
                (!savingClientId || savingClientId > clientId))) {
              savePriority = state.saving;
              savingClientId = clientId;
            }
          }
          resolve(savingClientId);
        }, SAVE_DELAY);
      });
    }

    _getUpdateCounts() {
      const updateCounts = {};
      for (const [clientId, state] of Object.entries(this._getStates())) {
        updateCounts[clientId] = state.updateCount || 0;
      }
      return updateCounts;
    }

    async _submit(options) {
      // Must be implemented by subclasses.
    }

    /**
     * Give the editor a chance to prepare the content before it is submitted.
     *
     * @param {Object} options the save options
     * @returns {Promise<boolean>} {@code false} to postpone the save
     */
    async _beforeSubmit(options) {
      if (typeof this._config.beforeSubmit === 'function') {
        return this._config.beforeSubmit(options);
      }
      return true;
    }
  }

  /**
   * Autosaver that synchronizes the states of the clients using ChainPad.
   */
  class ChainPadSaver extends GenericSaver {
    constructor(config) {
      super();

      this._revertList = [];

      this._initializing = new Promise(resolve => {
        this._notifyReady = () => {
          // Mark the Saver as ready right away (rather than using a promise callback which would be called on the next
          // tick), to be visible to the code executed right after _notifyReady is called.
          this._initializing = false;
          resolve();
        };
      });

      this._config = {...config};
      // The cached states of all the clients.
      this._states = {
        [this._getClientId()]: this._state
      };

      this._realtimeInput = ChainPadNetflux.start(this._getRealtimeConfig());
      this._revertList.push(() => {
        this._realtimeInput?.stop();
        delete this._realtimeInput;
      });

      const visibilityChangeListener = () => {
        if (document.visibilityState === 'hidden') {
          // Push uncommitted changes to the server because when a document is hidden its window can be closed without
          // notice, so this might be the last chance to propagate our local state to the other collaborators.
          this._pushState(true);
        }
      };
      document.addEventListener('visibilitychange', visibilityChangeListener);
      this._revertList.push(() => {
        document.removeEventListener('visibilitychange', visibilityChangeListener);
      });
    }

    _getClientId() {
      return this._config.userName;
    }

    _getStates() {
      return this._states;
    }

    async _pushState(immediate) {
      this._state.id = this._myId;
      this._getStates()[this._getClientId()] = this._state;
      this._onLocal();
      if (immediate) {
        this._chainpad.sync();
        await new Promise(resolve => this._chainpad.onSettle(resolve));
      }
    }

    _isConnected(state) {
      return this._userList.users.includes(state.id);
    }

    async toBeReady() {
      if (this._initializing) {
        await this._initializing;
      }
      return this;
    }

    _getRealtimeConfig() {
      return {
        initialState: '{}',
        network: this._config.network,
        userName: this._config.userName || '',
        channel: this._config.channel,
        crypto: Crypto,
        // Operational Transformation
        patchTransformer: ChainPad.SmartJSONTransformer,
  
        onRemote: this._onRemote.bind(this),
        onReady: this._onReady.bind(this),
        onLocal: this._onLocal.bind(this),
        onAbort: this.stop.bind(this)
      };
    }

    _onReady(info) {
      this._myId = info.myId;
      this._chainpad = info.realtime;
      this._userList = info.userList;
      this._notifyReady();
      this._onLocal();
    }

    _onRemote() {
      if (this._initializing) {
        return;
      }

      const remoteStates = this._chainpad.getUserDoc();
      // debug('Received remote states: ', remoteStates);

      try {
        this._states = JSON.parse(remoteStates);
        this._state = this._getStates()[this._getClientId()] || this._state;
        this._updateState();
      } catch (e) {
        warn("Unable to parse remote states.", e);
      }
    }

    _onLocal() {
      if (this._initializing) {
        return;
      }
      const localStates = jsonSortify(this._states);
      this._chainpad.contentUpdate(localStates);
      const remoteStates = this._chainpad.getUserDoc();
      if (remoteStates !== localStates) {
        warn("Unexpected remote states after synchronization: ", {
          expected: localStates,
          actual: remoteStates
        });
      }
    }

    /**
     * Stop the autosave when the user disallows realtime or when the WebSocket is disconnected.
     */
    async stop() {
      // Cancel the scheduled save, the postponed save retry and the version update.
      clearTimeout(this._saveTimer);
      clearTimeout(this._versionTimer);
      this._clearRetry();

      if (this._chainpad) {
        // Push uncommitted changes to the server before disconnecting.
        await this._pushState(true);
        delete this._chainpad;
      }

      // Disconnect from the realtime channel and revert the changes made by this saver (i.e. remove event listeners,
      // restore action buttons behaviour).
      this._revertList.forEach(revert => revert());
    }
  }

  /**
   * A ChainPadSaver implementation specific to XWiki.
   */
  class XWikiSaver extends ChainPadSaver {
    constructor(config) {
      super({
        formId: 'edit',
        onLocalStatusChange: () => {},
        onStatusChange: () => {},
        onCreateVersion: () => {},
        ...config
      });
    }

    _onReady(info) {
      super._onReady(info);

      // There's a very small chance that the preview button might cause problems, so let's just get rid of it.
      const form = document.getElementById(this._config.formId);
      const $previewButton = $(form).find('input[name="action_preview"]');
      if ($previewButton.is(':visible')) {
        $previewButton.hide();
        this._revertList.push(() => {
          $previewButton.show();
        });
      }

      this._overwriteAjaxSaveAndContinue(form);

      const beforeSaveHandler = event => {
        // Let the programmatic click from _submit go through (the saver is already saving).
        if (this._submitting) {
          return;
        }
        // Always take over the save, even when another save is in progress: letting the native save go through would
        // bypass the saver and its version synchronization, and could save a stale content. If a save is already in
        // progress we queue the request and execute it as soon as the current save finishes.
        event.preventDefault();
        event.stopImmediatePropagation();
        if (this._state.saving) {
          this._pendingSave = {button: event.target};
          this._notifySaveQueued();
          return;
        }
        this._save({button: event.target});
      };
      $(form).on('xwiki:actions:beforeSave.realtime-saver', beforeSaveHandler);
      this._revertList.push(() => {
        $(form).off('xwiki:actions:beforeSave.realtime-saver', beforeSaveHandler);
      });
    }

    _overwriteAjaxSaveAndContinue(form) {
      const self = this;
      const originalAjaxSaveAndContinue = $.extend({}, XWiki.actionButtons.AjaxSaveAndContinue.prototype);
      const newAjaxSaveAndContinue = {
        // Prevent the save buttons from reloading the page. Instead, reset the editor's content.
        // FIXME: The in-place editor is also overriding reloadEditor, before this code is executed, so here we're
        // actually overwritting in-place editor's behavior.
        reloadEditor: () => {
          xwikiDocument.reload();
          // HACK: Replicate the behavior from the in-place editor.
          setTimeout(() => {
            $(form).trigger('xwiki:actions:reload');
          }, 0);
        },
        // Redirect only after we have confirmation that the saver state has been propagated to all clients.
        maybeRedirect: function(continueEditing) {
          if (continueEditing) {
            return originalAjaxSaveAndContinue.maybeRedirect.apply(this, arguments);
          }
          // The content is already saved on the server at this point. Waiting for the other collaborators to
          // acknowledge the new version can take a long time (e.g. while they are typing), which made the user think
          // that the save didn't work and press Ctrl+S again. Don't block the navigation on the synchronization.
          self._redirectAfterSettle(this, arguments, originalAjaxSaveAndContinue);
          return true;
        }
      };
      $.extend(XWiki.actionButtons.AjaxSaveAndContinue.prototype, newAjaxSaveAndContinue);
      this._revertList.push(() => {
        // Revert only if the method has not been overridden by another script.
        for(const [methodName, method] of Object.entries(newAjaxSaveAndContinue)) {
          if (XWiki.actionButtons.AjaxSaveAndContinue.prototype[methodName] === method) {
            XWiki.actionButtons.AjaxSaveAndContinue.prototype[methodName] = originalAjaxSaveAndContinue[methodName];
          }
        }
      });
    }

    _redirectAfterSettle(context, args, originalAjaxSaveAndContinue) {
      let redirected = false;
      const redirect = () => {
        if (!redirected) {
          redirected = true;
          originalAjaxSaveAndContinue.maybeRedirect.apply(context, args);
        }
      };
      if (this._chainpad) {
        this._chainpad.onSettle(redirect);
      }
      setTimeout(redirect, 1500);
    }

    _updateState(push, immediate) {
      super._updateState(push, immediate);

      this._notifyStatusChange();

      let latestVersion = '0.0';
      let savedBy;
      let contentRevision = null;
      for (const [clientId, state] of Object.entries(this._getStates())) {
        if (this._compareVersions(state.version || '0.0', latestVersion) > 0) {
          latestVersion = state.version;
          savedBy = clientId;
          contentRevision = state.contentRevision || null;
        }
      }
      if (this._compareVersions(latestVersion, xwikiDocument.version) > 0) {
        // Remember the latest version but don't tell the server that we have seen it yet. The editor content is not
        // necessarily synchronized with the realtime document (e.g. the realtime sync is paused during an IME
        // composition, a 3-way merge failed, or on large pages the save channel is ahead of the content channel). If
        // we advanced the previous version in that state, the server would skip its merge conflict detection and a
        // subsequent save could silently overwrite the changes of the other collaborators.
        //
        // The version is applied only after we actually received the content that was saved (see _applyPendingVersion),
        // which is checked against the content channel instead of waiting for a fixed delay.
        if (this._pendingVersion?.number !== latestVersion) {
          // A new version is pending: check it more often (the delay grows if the content doesn't arrive).
          this._versionCheckDelay = VERSION_CHECK_INTERVAL;
        }
        this._pendingVersion = {
          number: latestVersion,
          author: savedBy,
          contentRevision,
          // Keep the original timestamp when the pending version didn't change, so that the fallback timeout measures
          // how long we have been waiting for this specific version.
          since: this._pendingVersion?.number === latestVersion ? this._pendingVersion.since : Date.now()
        };
        this._applyPendingVersion();
      } else {
        this._pendingVersion = null;
      }
    }

    /**
     * Check periodically (while a version is pending) that the content channel has caught up and then apply the
     * version.
     */
    _scheduleVersionApply() {
      if (this._versionTimer) {
        return;
      }
      const delay = Math.min(this._versionCheckDelay || VERSION_CHECK_INTERVAL, VERSION_CHECK_MAX_INTERVAL);
      this._versionTimer = setTimeout(() => {
        this._versionTimer = null;
        this._applyPendingVersion();
      }, delay);
      // Back off: if the content of the saved version is still not received, don't check as often.
      this._versionCheckDelay = Math.min(delay * 2, VERSION_CHECK_MAX_INTERVAL);
    }

    _clearVersionTimer() {
      if (this._versionTimer) {
        clearTimeout(this._versionTimer);
        this._versionTimer = null;
      }
    }

    _isContentInSync() {
      return typeof this._config.isContentInSync === 'function' ? this._config.isContentInSync() !== false : true;
    }

    _applyVersion(latestVersion, savedBy) {
      xwikiDocument.update({
        version: latestVersion,
        modified: Date.now(),
        isNew: false
      });
      if (savedBy !== this._getClientId()) {
        this._config.onCreateVersion({
          number: latestVersion,
          date: xwikiDocument.modified,
          author: savedBy
        });
      }
    }

    /**
     * Apply the pending version if:
     * <ul>
     *   <li>the editor content is synchronized with the realtime document (no deferred remote change, no composition,
     *   no failed merge);</li>
     *   <li>the content that was saved with this version has actually been received on the content channel.</li>
     * </ul>
     * Otherwise keep the version pending and check again later. This is what prevents the server from skipping its
     * merge conflict detection (and thus silently overwriting the changes of the other collaborators) when the save
     * channel is ahead of the content channel.
     */
    _applyPendingVersion() {
      const pendingVersion = this._pendingVersion;
      if (!pendingVersion) {
        this._clearVersionTimer();
        return;
      }
      const decision = this._getPendingVersionDecision(pendingVersion);
      if (decision === 'wait') {
        // Either the editor content is not synchronized with the realtime document yet, or the content that was saved
        // with this version hasn't been received yet. Telling the server that we have seen this version in that state
        // would make it skip its merge conflict detection, and our next save could silently overwrite the changes
        // that we haven't received. Keep the version pending and check again later.
        this._scheduleVersionApply();
        return;
      }
      this._pendingVersion = null;
      this._clearVersionTimer();
      this._versionCheckDelay = VERSION_CHECK_INTERVAL;
      if (decision === 'drop') {
        // We couldn't confirm that we have the content of this version. Don't advance the previous version: the next
        // save will rely on the server-side 3-way merge (which is safe) instead of letting the server skip its
        // conflict detection.
        warn('The content of the saved version could not be confirmed in time. The previous version is not advanced; ' +
          'the next save will use the server side merge.', {
            version: pendingVersion.number,
            contentRevision: pendingVersion.contentRevision
          });
        return;
      }
      if (this._compareVersions(pendingVersion.number, xwikiDocument.version) <= 0) {
        return;
      }
      this._applyVersion(pendingVersion.number, pendingVersion.author);
    }

    /**
     * Decide what to do with the pending version.
     *
     * @param {Object} pendingVersion the version waiting to be applied
     * @returns {string} {@code 'apply'} if the content of the saved version has been received, {@code 'drop'} if we
     *   can't confirm it anymore, {@code 'wait'} if we should check again later
     */
    _getPendingVersionDecision(pendingVersion) {
      if (!this._isContentInSync()) {
        return 'wait';
      }
      const elapsed = Date.now() - pendingVersion.since;
      if (!pendingVersion.contentRevision) {
        // The client that saved the content didn't advertise the content revision (it runs an older version). Give the
        // content channel some time to deliver the changes before advancing the version.
        return elapsed >= VERSION_LEGACY_DELAY ? 'apply' : 'wait';
      }
      if (this._hasContentRevision(pendingVersion.contentRevision)) {
        return 'apply';
      }
      return elapsed >= VERSION_CONFIRMATION_TIMEOUT ? 'drop' : 'wait';
    }

    /**
     * Apply the version that was received while the editor content was not synchronized with the realtime document.
     */
    refreshVersion() {
      this._applyPendingVersion();
    }

    _notifyStatusChange() {
      const localStatus = (this._state.saving && 1) || (this._state.dirty ? 0 : 2);
      if (this._previousLocalStatus !== localStatus) {
        this._previousLocalStatus = localStatus;
        this._config.onLocalStatusChange(localStatus);
      }

      const globalStatus = (this._isSomeoneSaving() && 1) || (this._isSomeoneDirty() ? 0 : 2);
      if (this._previousGlobalStatus !== globalStatus) {
        this._previousGlobalStatus = globalStatus;
        this._config.onStatusChange(globalStatus);
      }
    }

    async toBeReady() {
      const result = await super.toBeReady();
      this._notifyStatusChange();
      if (!xwikiDocument.isNew) {
        // Retrieve information about the initial version, when joining the editing session, but without blocking the
        // saver ready state.
        xwikiDocument.getRevision(xwikiDocument.version).then(revision => {
          this._config.onCreateVersion({
            number: revision.version,
            date: new Date(revision.modified).getTime(),
            author: {
              reference: this._getAbsoluteUserReference(revision.author),
              name: revision.authorName
            }
          });
        }).catch(error => {
          console.debug('Failed to retrieve information about the initial version.', error);
        });
      }
      return result;
    }

    _getAbsoluteUserReference(userReference) {
      const usersSpaceReference = XWiki.Model.resolve('XWiki', XWiki.EntityType.SPACE, xwikiDocument.documentReference);
      return XWiki.Model.serialize(XWiki.Model.resolve(userReference, XWiki.EntityType.DOCUMENT, usersSpaceReference));
    }

    _compareVersions(a, b) {
      const [aMajor, aMinor] = (a + '').split('.').map(Number);
      const [bMajor, bMinor] = (b + '').split('.').map(Number);
      return aMajor - bMajor || aMinor - bMinor;
    }

    _getSavePriority({button}) {
      // Give higher priority to manual saves (when the user clicks on the save button). Also give higher priority to
      // Save & View over Save & Continue. The former leaves the edit mode so we want to make sure we don't lose unsaved
      // changes, while the latter keeps the user in the edit mode where we have autosave.
      if (button) {
        // Manual save
        return button.getAttribute('name') === 'action_save' ? 3 : 2;
      } else {
        // Autosave
        return super._getSavePriority();
      }
    }

    async _submit({button}) {
      // The merge conflict modal is already displayed (from a previous save attempt). Clicking the save button again
      // would reopen the same modal and reset the fields the user did not submit yet. We don't want that.
      if ($('#previewDiffModal').is(':visible')) {
        throw new Error('Merge conflict prevents save.');
      }

      const isAutoSave = !button;
      button = button || this._getSaveButton(true);
      if (!$(button).is(':enabled')) {
        throw new Error('The save button is disabled or missing.');
      }

      const form = document.getElementById(this._config.formId);
      const removeListeners = [];
      const submitResultPromise = this._getSubmitResult(form, removeListeners);

      const restoreVersionSummary = this._maybeSetAutoSaveVersionSummary(form, isAutoSave);
      const savePrevented = this._clickSaveButton(button);
      restoreVersionSummary?.();

      if (savePrevented) {
        // The save is prevented if the form has invalid data (e.g. missing mandatory title). In this case the
        // xwiki:document:saved and xwiki:document:saveFailed events are not triggered, so we need to remove the
        // corresponding event listeners and reject the save.
        removeListeners.forEach(removeListener => removeListener());
        throw new Error('Save prevented. Verify that the form has valid data.');
      }

      this._afterSave(await submitResultPromise);
    }

    /**
     * Click the save button and let the beforeSave handler know that this is a programmatic click (so that it doesn't
     * queue it as a user request).
     *
     * @returns {boolean} {@code true} if the save was prevented by another listener
     */
    _clickSaveButton(button) {
      let savePrevented = true;
      const listener = event => {
        savePrevented = event.isDefaultPrevented();
      };
      $(button).on('xwiki:actions:save.realtime-saver', listener);
      this._submitting = true;
      try {
        $(button).click();
      } finally {
        this._submitting = false;
      }
      $(button).off('xwiki:actions:save.realtime-saver', listener);
      return savePrevented;
    }

    _maybeSetAutoSaveVersionSummary(form, isAutoSave) {
      const commentInput = form?.querySelector('input[name="comment"]');
      if (commentInput && isAutoSave) {
        // Backup the version summary before setting the auto-save value.
        const versionSummary = commentInput.value;
        commentInput.value = Messages.autoSaveSummary;
        return () => {
          // Restore the version summary after the auto-save was triggered.
          commentInput.value = versionSummary;
        };
      }
    }

    _getSaveButton(continueEditing) {
      const form = document.getElementById(this._config.formId);
      return form.querySelector('input[name="action_save' + (continueEditing ? 'andcontinue' : '') + '"]');
    }

    _getSubmitResult(form, removeListeners) {
      return new Promise((resolve, reject) => {
        this._once(form, removeListeners, 'xwiki:document:saved.realtime-saver', (event, data) => {
          resolve(data);
        });
        this._once(form, removeListeners, 'xwiki:document:saveFailed.realtime-saver', (event, data) => {
          if (data.response.status === 409) {
            debug('Save blocked by merge conflict');
            // Keep the saving flag while the user deals with the merge conflict modal (i.e. we don't want the merge
            // conflict to be handled by multiple users because this leads to more merge conflicts).
            this._waitForMergeConflictResolution(form).then(resolve, reject);
          } else {
            reject(new Error('Failed to save.'));
          }
        });
      });
    }

    async _waitForMergeConflictResolution(form) {
      // There are multiple events that signal the merge conflict resolution. We want to wait for which one comes first
      // and then remove the other listeners. For this, we collect all the remove listener functions.
      const removeListeners = [];
      return new Promise((resolve, reject) => {
        // Wait for the document to be saved (after the merge conflict is resolved) or for the save to fail (which is
        // triggered also when the merge conflict modal fails to be fetched from the server).
        this._getSubmitResult(form, removeListeners).then(resolve, reject);
        // ... or for the editor to be reloaded, if the user decides to discard the local changes.
        this._once(form, removeListeners, 'xwiki:actions:reload', () => {
          reject(new Error('Discarding local changes by reloading the editor.'));
        });
        // ... or for the merge conflict modal to be closed without resolving the conflict.
        this._once(document, removeListeners, 'hide.bs.modal.realtime-saver', '#previewDiffModal', () => {
          if ($('#previewDiffModal').data('action') === 'cancel') {
            reject(new Error('Save canceled.'));
          } else {
            // The modal was closed but not canceled so we still need to wait for a save (successful or not) or reload
            // event. Keep the other event listeners in the group.
            return true;
          }
        });
      });
    }

    /**
     * Do something when any of the events from a group is triggered for the first time (once).
     *
     * @param {Element} target the target element on which the event listener is registered
     * @param {Array<Function>} removeListeners the list of event listeners to remove after an event from the group is
     *   triggered
     * @param {...any} args the arguments passed when registering the event listener
     */
    _once(target, removeListeners, ...args) {
      // Wrap the original handler so that we can remove all the event listeners in the group after one of them is
      // triggered.
      const originalHandler = args.at(-1);
      args[args.length - 1] = (...params) => {
        const result = originalHandler(...params);
        if (result !== true) {
          // Cleanup.
          removeListeners.forEach(removeListener => removeListener());
        }
        return result;
      };
      $(target).one(...args);
      removeListeners.push(() => $(target).off(...args));
    }

    _afterSave({newVersion, autoMergedConflicts}) {
      if (autoMergedConflicts) {
        // The server had to merge some conflicting changes on its own: tell the user, without blocking them, that
        // the conflicting parts may have been resolved in favor of another version (recoverable from the history).
        this._notifyAutoMergedConflicts();
      }
      if (newVersion === xwikiDocument.version) {
        // The version didn't change because the document hasn't been modified.
        return;
      } else if (newVersion === '1.1') {
        debug('Created document version 1.1');
      } else {
        debug(`Version bumped from ${xwikiDocument.version} to ${newVersion}.`);
      }
      this._state.version = newVersion;
      this._config.onCreateVersion({
        number: newVersion,
        date: Date.now(),
        author: this._getClientId()
      });
    }

    save(continueEditing) {
      return this._save({button: this._getSaveButton(continueEditing)});
    }
  }

  return XWikiSaver;
});
