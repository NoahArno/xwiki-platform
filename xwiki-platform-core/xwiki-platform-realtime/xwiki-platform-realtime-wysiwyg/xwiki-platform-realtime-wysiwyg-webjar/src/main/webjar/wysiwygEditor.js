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
define('xwiki-realtime-wysiwyg', [
  'jquery',
  'xwiki-realtime-toolbar',
  'chainpad-netflux',
  'xwiki-realtime-userData',
  'xwiki-realtime-typingTests',
  'xwiki-realtime-interface',
  'xwiki-realtime-saver',
  'chainpad',
  'xwiki-realtime-crypto',
  'xwiki-realtime-document',
  'xwiki-realtime-wysiwyg-patches',
  'xwiki-realtime-wysiwyg-editHistory',
  'xwiki-l10n!xwiki-realtime-messages'
], function (
  /* jshint maxparams:false */
  $, Toolbar, ChainPadNetflux, UserData, TypingTest, Interface, Saver, ChainPad, Crypto, xwikiDocument, Patches,
  EditHistory, Messages
) {
  'use strict';

  const EDITOR_TYPE = 'wysiwyg';

  const ConnectionStatus = {
    // Before trying to connect to the realtime session, and after leaving it.
    DISCONNECTED: 0,
    // While trying to connect to the realtime session.
    CONNECTING: 1,
    // After successfully connecting to the realtime session, as long as the edited content can be patched.
    CONNECTED: 2,
    // While connected to the realtime session, when the edited content can't be patched (e.g. because the content is
    // being refreshed after a macro was inserted, which requires server-side rendering).
    PAUSED: 3
  };

  // Hardening of the connection to the real-time session. The session can silently stay in the "connecting" state
  // (read-only content, disabled save buttons, no way out other than reloading the page), for instance when the
  // WebSocket connection was lost (HTTP proxy idle timeout, expired session, server restart) and rejoining the session
  // fails.
  const CONNECTION = {
    // How long we wait for the session to become ready before telling the user that it takes too long and offering them
    // to continue editing alone.
    TIMEOUT: 30000,
    // How many times we retry to fetch the document channels when rejoining the session, before falling back to single
    // editing. The failure is often transient (the server may be restarting, or a proxy may have dropped the request).
    RECONNECT_ATTEMPTS: 3,
    // How long we wait before retrying to fetch the document channels when rejoining the session.
    RECONNECT_RETRY_DELAY: 1000,
    // How long we wait for the session to be left before restoring the standard editor by force. Leaving the session
    // can block when it tries to push the last changes through a connection that is not available anymore.
    LEAVING_TIMEOUT: 5000
  };

  // The synchronized content can be large (tens or hundreds of KB). Logging it on every local / remote change is very
  // expensive, both because the strings have to be copied and because REALTIME_DEBUG keeps all the logs in memory. This
  // is especially visible with 3-4 coeditors, where the amount of logged content grows multiplicatively, and it ends up
  // producing GC pauses and, in the long run, a lot of retained memory. Log only the content size by default; set
  // `window.REALTIME_DEBUG.verbose = true` before joining the session to log the full content (useful when debugging).
  function contentForLog(content) {
    if (globalThis.REALTIME_DEBUG?.verbose || content.length <= 500) {
      return content;
    }
    // Keep a small preview (enough to recognize the edit) and the total size, instead of copying the whole content.
    return content.slice(0, 500) + `... [${content.length} characters]`;
  }

  function contentSummary(content) {
    if (globalThis.REALTIME_DEBUG?.verbose) {
      return {content};
    }
    return {length: content.length, preview: contentForLog(content).slice(0, 120)};
  }

  // How many times the IME composition safety net can be re-armed while the editor still has the focus.
  const COMPOSITION_MAX_WATCHDOG_COUNT = 4;

  // An IME commits once per word, so reconciling the local and remote content after every word is expensive on large
  // pages. When the user keeps typing (a new composition starts shortly after the previous one ended) we wait a bit
  // longer before reconciling, so that a burst of words results in a single reconciliation. The longer delay is only
  // used while the user is actively composing; a new composition cancels the pending reconciliation anyway.
  const COMPOSITION_RESUME_DELAY = 500;
  const COMPOSITION_RESUME_BURST_DELAY = 1500;
  const COMPOSITION_BURST_WINDOW = 2000;

  class RealtimeEditor {
    constructor(editor, realtimeContext) {
      this._editor = editor;
      this._realtimeContext = realtimeContext;

      // The editor wrapper used to smoothly update (patch) the edited content without losing the caret position.
      this._patchedEditor = new Patches(editor);
      // The patcher must not restore the selection while an IME composition is active: programmatic selection changes
      // cancel the browser's composition and commit the raw pinyin (e.g. "dans" instead of "但是").
      this._patchedEditor.isComposing = () => this._isComposing;
      this._patchedEditor.onSelectionRestoreSkipped = () => {
        this._connection.composition.selectionRestoreSkipped++;
      };

      // The channel used to synchronize the edited content (notify others when you make a change and be notified when
      // others make changes).
      this._channel = realtimeContext.channels[EDITOR_TYPE];

      // The channel used to synchronize the content (auto)save (notify others when you save and be notified when others
      // save, in order to avoid merge conflicts and creating unnecessary document revisions).
      this._saverChannel = realtimeContext.channels.saver;

      // The channel used to synchronize the user caret position (notify others when your caret position changes and be
      // notified when others' caret position changes).
      this._userDataChannel = realtimeContext.channels.userData;

      this._connection = {
        status: ConnectionStatus.DISCONNECTED,
        // Diagnostic counters for IME composition handling. Visible in the console debug log at composition end.
        composition: {starts: 0, ends: 0, updates: 0, missingEnds: 0, remoteDeferred: 0, selectionRestoreSkipped: 0},
        // Incremental text channel counters (diagnostics).
        incremental: {applied: 0, fallback: 0},
        // Set when a 3-way merge failed. The local content is then kept as is (without pushing it, to avoid deleting
        // the remote changes) and the save relies on the server-side merge, which is why we must not advance the
        // previous version in this case.
        mergeFailed: false,
        // The promise of the reconciliation that was triggered by the end of an IME composition, if any. The save flow
        // waits for it before submitting the content.
        pendingSync: null,
        // The latest content that was actually applied to (or read from) the editor DOM. Comparing it with the current
        // ChainPad document detects the cases where remote changes have been received but not applied yet, which is
        // important on large pages where the save channel can be ahead of the content channel.
        lastAppliedContent: null
      };

      // IME / composition handling. While the user is composing we pause the realtime sync so that an incoming remote
      // patch cannot replace the text node holding the in-progress composition, which would make the browser cancel
      // the composition and commit incomplete text.
      //
      // We PAUSE rather than queue the incoming update, and this is essential for data safety: pausing makes both
      // directions no-op (see _onLocal / _onRemote), so the editor DOM can never fall behind the replicated document,
      // and _resumeRealtimeSync() reconciles the two with a 3-way merge. Pushing the editor content after it has
      // fallen behind sends a patch computed against the latest committed document, and therefore DELETES the
      // collaborators' concurrent edits.
      this._isComposing = false;
      // Short grace period after the last composition before the sync is resumed, so that a burst of IME commits
      // (one per word) results in a single reconciliation instead of one per word.
      this._compositionResume = null;
      this._lastCompositionEndAt = 0;
      // Safety net: a browser can abort a composition without firing `compositionend` (e.g. when the composed DOM
      // node is replaced, or when the composition is cancelled on focus loss), so never stay paused forever.
      this._compositionWatchdog = null;
      this._compositionMaxDelay = 15000;
      // Throttle the "waiting for the synchronization before saving" notification so that pressing Ctrl+S several
      // times doesn't stack several notifications.
      this._saveWaitingNotificationAt = 0;
      this._saveCompositionNotificationAt = 0;

      // Don't create the checkbox if we can't connect to the WebSocket service.
      if (realtimeContext.realtimeEnabled !== 0) {
        this._createAllowRealtimeCheckbox();
      }

      if (realtimeContext.realtimeEnabled) {
        this._startRealtimeSync();
      }
    }

    setEditable(editable) {
      this._editor.setReadOnly(!editable);
      $('.buttons [name^="action_save"]').prop('disabled', !editable);
    }

    async lockDocument() {
      const getDocumentLock = new Promise((resolve, reject) => {
        if (XWiki.DocumentLock) {
          resolve(XWiki.DocumentLock);
        } else {
          require(['xwiki-document-lock'], resolve, reject);
        }
      });
      XWiki.DocumentLock = await getDocumentLock;
      XWiki.EditLock = new XWiki.DocumentLock();
      return XWiki.EditLock.lock();
    }

    _setConnectionStatus(status) {
      if (this._connection.status === ConnectionStatus.CONNECTED && status !== ConnectionStatus.CONNECTED) {
        // Remember the content before the connection is lost, in order to be able to perform a 3-way merge when / if
        // the connection is re-established.
        this._connection.remoteContentBeforeDisconnect = this._connection.chainpad.getUserDoc();
      }
      this._connection.status = status;
      this._editor.setConnectionStatus(status);
    }

    async toBeConnected() {
      return await this._connection.promise;
    }

    _startRealtimeSync() {
      this._connection.promise = new Promise(resolve => {
        this._connection.resolve = resolve;
      });

      this._setConnectionStatus(ConnectionStatus.CONNECTING);
      this._armConnectionWatchdog();

      // List of pretty names of all users (mapped with their server ID).
      this._connection.userData = {};

      // Don't let the user edit until the real-time framework is ready.
      this.setEditable(false);

      this._createToolbar();

      // Check the session storage for unsaved changes from a previous collaboration session.
      this._maybeRestoreUnsavedChanges();

      this._connection.realtimeInput = ChainPadNetflux.start(this._getRealtimeOptions());

      // Notify the others that we're editing in realtime.
      this._realtimeContext.setRealtimeEnabled(true);

      // Make sure the Allow Realtime Collaboration checkbox matches the connection state.
      Interface.getAllowRealtimeCheckbox().prop('checked', true).prop('disabled', true);

      this._addNetfluxChannelToSubmittedData();
      this._registerEventListeners();

      // Export the typing tests to the window.
      // Call like `test = easyTest()`
      // Terminate the test like `test.cancel()`
      globalThis.easyTest = this._easyTest.bind(this);

      return this._connection.promise;
    }

    _maybeRestoreUnsavedChanges() {
      // We use the session storage to keep unsaved changes.
      this._sessionStorageKey = 'xwiki.realtime.unsavedChanges/' +
        XWiki.Model.serialize(xwikiDocument.documentReference) + '/' + this._editor.getFormFieldName();

      // If present, the remote content before disconnect is always more recent than the last saved content, so it wins.
      if (typeof this._connection.remoteContentBeforeDisconnect !== 'string') {
        // The remote content before disconnect is not known, so we check if there are unsaved changes in the session
        // storage, from a previous collaboration session.
        const {previous, current} = JSON.parse(sessionStorage.getItem(this._sessionStorageKey) || '{}');
        if (typeof previous === 'string' && typeof current === 'string') {
          // Rebase unsaved changes on top of the current content.
          const next = this._patchedEditor.getHyperJSON({force: true});
          if (next === current) {
            // It looks like our unsaved changes were saved in the end, so there's nothing to restore.
            return;
          }
          const merged = this._merge(previous, next, current);
          let failedToRestore = this._connection.lastMergeFailed;
          if (merged !== null) {
            this._patchedEditor.setHyperJSON(merged);
          } else {
            // Keep the local content as is (the merge failure is reported below) and let the server merge on save.
            failedToRestore = true;
          }
          // Rebase the local unsaved changes on top of the remote content when connecting to the realtime session.
          this._connection.remoteContentBeforeDisconnect = previous;
          this.toBeConnected().then(() => {
            failedToRestore = failedToRestore || this._connection.lastMergeFailed;
            if (failedToRestore) {
              this._editor.showNotification(Messages.unsavedChangesRestoreFailed, 'warning');
            } else {
              this._editor.showNotification(Messages.unsavedChangesRestored, 'info');
            }
          });
        }
      }
    }

    _registerEventListeners() {
      let formActionInProgress = false;

      this._connection.listeners = [
        // Listen to local changes and propagate them to the other users.
        this._editor.onChange(() => {
          // The editor content changed, so the cached serialization is stale. Invalidating it here (before the
          // debounced local change handling) makes sure that the next read (e.g. a remote change that arrives while
          // the user is typing) doesn't use an outdated version of the content.
          this._patchedEditor.invalidateCache();
          formActionInProgress = false;
          this._scheduleLocalChangeHandling();
        }),

        this._editor.onLock(this._pauseRealtimeSync.bind(this)),
        this._editor.onUnlock(() => {
          // The editor is usually unlocked after the content is refreshed (e.g. after a macro is inserted). We execute
          // our handler on the next tick because our handler can trigger a new refresh (e.g. if we received remote
          // changes that either add a new macro or modify the parameters of an existing macro), and we want to avoid
          // executing "nested" refresh (async) commands because CKEditor doesn't handle them well.
          setTimeout(this._resumeRealtimeSync.bind(this), 0);
        })
      ];

      const form = document.getElementById(RealtimeEditor._getFormId());
      const onFormAction = () => {
        // Flush the uncommitted work back to the server on actions that might cause the editor to be destroyed without
        // the beforeDestroy event being called.
        this._flushUncommittedWork();

        // Don't keep and restore unsaved changes if the user leaves the edit session as a result of a form action:
        // * for cancel action the user explicitly decided to discard the unsaved changes
        // * for save action there are no unsaved changes
        // * for reload action we need to take the latest version of the content from the server
        formActionInProgress = true;
      };
      $(form).on('xwiki:actions:cancel xwiki:actions:save xwiki:actions:reload', onFormAction);
      this._connection.listeners.push({
        removeListener: () => {
          $(form).off('xwiki:actions:cancel xwiki:actions:save xwiki:actions:reload', onFormAction);
        }
      });

      const resetContent = this._resetContent.bind(this);
      $(form).on('xwiki:actions:reload', resetContent);
      this._connection.listeners.push({
        removeListener: () => {
          $(form).off('xwiki:actions:reload', resetContent);
        }
      });

      // Leave the realtime session and stop the autosave when the editor is destroyed. We have to do this because the
      // editor can be destroyed without the page being reloaded (e.g. when editing in-place).
      this._connection.listeners.push(this._editor.onBeforeDestroy((event) => {
        // Notify the others that we're not editing anymore.
        this._realtimeContext.destroy();

        // Destroy the editor only after all uncommitted work has been pushed to the server.
        event.data.promises.push(this._onAbort());
      }, true));

      // Push unsaved changes to the session storage when the page becomes hidden. We don't save because it can lead to
      // a merge conflict that would not be seen and resolved until the page is visible again (blocking the save for the
      // other realtime collaborators in the mean time). Even if we save by forcing an overwrite, we might not be able
      // to propagate the new version (that we get in the response) to the other collaborators (e.g. if the page was
      // hidden because the user navigated to a different page or closed the browser tab), which would lead to a merge
      // conflict on their side. Moreover, saving whenever the user switches to a different tab affects our automated
      // functional tests which rely a lot on tab switching. Last but not least, we could have multiple users leaving
      // the collaboration session at the same time, e.g. at the end of a meeting, which would lead to many revisions
      // overwriting each other. Ideally, we would have an "auto-save" bot server-side that connects to the realtime
      // session and uses its own ChainPad instance to reconstruct the content from the received patches, but it's not
      // easy to run ChainPad (JavaScript) code server-side.
      const visibilityChangeListener = () => {
        if (document.visibilityState === 'hidden') {
          // The user is either switching to a different window / tab, or closing this window / tab or navigating away.
          // In all these cases the user is not actively editing anymore so first we make sure their local changes are
          // propagated to the other collaborators and then we store the unsaved changes in the session storage.
          //
          // 1. Push the local changes to the other collaborators immediately (instead of waiting for the scheduled
          //    timer). This will mark the content as dirty in the Saver if there are unsaved local changes.
          this._flushUncommittedWork();
          // 2. Store the unsaved local changes in the session storage, unless the user is leaving the edit session
          //    as a result of a form action (e.g. using the Cancel shortcut key).
          if (this._saver?.isDirty() && !formActionInProgress) {
            // The user might be leaving the editing session by accident (without using the form actions) and they have
            // unsaved changes that they might not want to lose.
            sessionStorage.setItem(this._sessionStorageKey, JSON.stringify({
              // We keep the last saved content as well in order to be able to perform a 3-way merge when the user joins
              // back the realtime collaboration session.
              previous: this._connection.lastSavedContent,
              current: this._patchedEditor.getHyperJSON({force: true})
            }));
          }
        } else if (document.visibilityState == 'visible') {
          // The user is actively editing again. Clean up the session storage.
          sessionStorage.removeItem(this._sessionStorageKey);
        }
      };
      document.addEventListener('visibilitychange', visibilityChangeListener);
      this._connection.listeners.push({
        removeListener: () => {
          document.removeEventListener('visibilitychange', visibilityChangeListener);
        }
      });

      this._registerCompositionListeners();
    }

    _registerCompositionListeners() {
      // A remote DOM patch that replaces the text node holding the in-progress composition makes the browser cancel the
      // composition and commit incomplete text. Remote changes that only modify other text nodes are applied directly
      // (see _onRemote) without touching the composition; the others are deferred until the composition ends.
      //
      // The listeners are attached only to the document that owns the editor's content wrapper: in standalone edit
      // mode that is the editor iframe's document, in in-place edit mode it is the main document. Listening on the
      // main document unconditionally would also catch compositions happening in unrelated fields (page title, edit
      // summary, macro / link dialogs) and would wrongly defer the editor's remote updates.
      const contentWrapper = this._editor.getContentWrapper();
      const compositionTarget = contentWrapper ? contentWrapper.ownerDocument : document;
      const handlers = {
        compositionstart: this._onCompositionStart.bind(this),
        compositionupdate: this._onCompositionUpdate.bind(this),
        compositionend: this._onCompositionEnd.bind(this),
        input: this._onCompositionFallbackInput.bind(this)
      };
      compositionTarget.addEventListener('compositionstart', handlers.compositionstart);
      compositionTarget.addEventListener('compositionupdate', handlers.compositionupdate);
      compositionTarget.addEventListener('compositionend', handlers.compositionend);
      // Use the capture phase to be notified even if the editor stops the propagation of the input event.
      compositionTarget.addEventListener('input', handlers.input, true);
      this._connection.listeners.push({
        removeListener: () => {
          compositionTarget.removeEventListener('compositionstart', handlers.compositionstart);
          compositionTarget.removeEventListener('compositionupdate', handlers.compositionupdate);
          compositionTarget.removeEventListener('compositionend', handlers.compositionend);
          compositionTarget.removeEventListener('input', handlers.input, true);
          // Don't resume here: the session teardown path already handles the paused state (see _onAbort).
          this._isComposing = false;
          this._clearCompositionTimers();
        }
      });
    }

    _onCompositionStart() {
      this._connection.composition.starts++;
      // The editor content is about to change without passing through the normal local change path, so don't keep a
      // serialization that may become stale during the composition.
      this._patchedEditor.invalidateCache();
      // The user is composing again: cancel a pending resume.
      this._clearCompositionResume();
      // Don't pause the whole synchronization: only the remote changes that touch the composition (or that are not
      // simple text changes) are deferred, at the time they are received (see _onRemote).
      this._isComposing = true;
      // Some IMEs fire start/end repeatedly while the user keeps composing, so (re)arm the safety net each time.
      this._compositionWatchdogCount = 0;
      this._armCompositionWatchdog();
    }

    _onCompositionEnd() {
      if (!this._isComposing) {
        return;
      }
      this._connection.composition.ends++;
      this._scheduleCompositionResume();
    }

    /**
     * Safety net for the browsers (and IMEs) that don't fire compositionend when the composition is replaced by a plain
     * text insertion, which happens for instance when the user types words quickly: a new composition can start before
     * the previous one ended, and the last commit only produces a regular input event.
     */
    _onCompositionFallbackInput(event) {
      if (this._isComposing && event.isComposing === false) {
        this._connection.composition.missingEnds++;
        this._scheduleCompositionResume();
      }
    }

    _onCompositionUpdate() {
      if (!this._isComposing) {
        return;
      }
      this._connection.composition.updates++;
      // Keep the composition protected as long as the IME keeps updating the composition string. This makes the safety
      // net (for a missing compositionend) independent of how long the user takes to compose.
      this._armCompositionWatchdog();
    }

    /**
     * Resume the realtime synchronization once the user has stopped composing for a short while. An IME commits once
     * per word, so resuming immediately would reconcile and push once per word, which is exactly the amplification that
     * makes typing lag grow with the number of editors. This grace period coalesces a burst of commits into a single
     * reconciliation. When the user keeps typing we wait a bit longer, so that a burst of words results in a single
     * reconciliation (a new composition cancels the pending resume anyway).
     */
    _scheduleCompositionResume() {
      const now = Date.now();
      if (now - this._lastCompositionEndAt < COMPOSITION_BURST_WINDOW) {
        this._compositionResumeDelay = COMPOSITION_RESUME_BURST_DELAY;
      } else {
        this._compositionResumeDelay = COMPOSITION_RESUME_DELAY;
      }
      this._lastCompositionEndAt = now;
      this._clearCompositionResume();
      this._compositionResume = setTimeout(this._endImeComposition.bind(this), this._compositionResumeDelay);
    }

    _armCompositionWatchdog() {
      this._clearCompositionWatchdog();
      this._compositionWatchdog = setTimeout(this._onCompositionWatchdog.bind(this), this._compositionMaxDelay);
    }

    _clearCompositionWatchdog() {
      if (this._compositionWatchdog) {
        clearTimeout(this._compositionWatchdog);
        this._compositionWatchdog = null;
      }
    }

    _clearCompositionResume() {
      if (this._compositionResume) {
        clearTimeout(this._compositionResume);
        this._compositionResume = null;
      }
    }

    _clearCompositionTimers() {
      this._clearCompositionWatchdog();
      this._clearCompositionResume();
    }

    /**
     * Safety net for a composition that never fires {@code compositionend} (e.g. the browser cancelled it when the
     * composed DOM node was replaced). Ending the composition programmatically while the user is still composing would
     * commit the raw pinyin, so we only do it when the editor is not focused anymore (which means that the composition
     * has most likely been abandoned). Otherwise we keep the composition protected and re-arm the safety net.
     */
    _onCompositionWatchdog() {
      this._compositionWatchdog = null;
      if (!this._isComposing) {
        return;
      }
      this._compositionWatchdogCount = (this._compositionWatchdogCount || 0) + 1;
      // Keep protecting a composition that is still active (the editor has the focus) but don't do it forever: if the
      // browser lost the compositionend for good, we still need to resume the synchronization at some point.
      if (this._isEditorFocused() && this._compositionWatchdogCount < COMPOSITION_MAX_WATCHDOG_COUNT) {
        console.debug('IME composition still active after the safety delay; keep protecting it.');
        this._compositionWatchdog = setTimeout(this._onCompositionWatchdog.bind(this), this._compositionMaxDelay);
        return;
      }
      console.debug('IME composition watchdog fired; ending the composition.');
      this._compositionWatchdogCount = 0;
      this._endImeComposition();
    }

    _isEditorFocused() {
      const contentWrapper = this._editor.getContentWrapper();
      return !!(contentWrapper?.ownerDocument?.hasFocus?.());
    }

    /**
     * End the current composition (if any) and resume the realtime sync, which reconciles the local and remote
     * content. Safe to call multiple times.
     */
    _endImeComposition() {
      if (!this._isComposing) {
        return;
      }
      this._isComposing = false;
      this._clearCompositionTimers();
      // The composition changed the editor content outside the regular onChange path; force a fresh serialization.
      this._patchedEditor.invalidateCache();
      console.debug('IME composition ended: ', this._connection.composition);
      // If a remote change was applied just before the composition ended, its edit history entry was postponed in
      // order to avoid touching the DOM during the composition. Save it now, before reconciling.
      if (this._connection.deferredRemoteHistory) {
        this._connection.deferredRemoteHistory = false;
        this._connection.editHistory?.saveState(/* local change */ false);
      }
      if (this._connection.deferredUserDataUpdate) {
        this._connection.deferredUserDataUpdate = false;
        this._onUserDataChange();
      }
      this._trackPendingSync(this._resumeRealtimeSync().then(() => {
        // Push the committed composition. The local content is not pushed while composing (it would send the raw
        // pinyin) and the reconciliation may have been a no-op if the sync wasn't paused.
        if (!this._connection.mergeFailed) {
          this._onLocal();
        }
      }));
    }

    /**
     * Keep track of the (asynchronous) reconciliation triggered by the end of a composition, so that the save flow can
     * wait for the editor content to be synchronized before submitting it.
     *
     * @param {Promise} promise the promise to track
     * @returns {Promise} the given promise
     */
    _trackPendingSync(promise) {
      if (promise && typeof promise.then === 'function') {
        const tracked = promise.finally(() => {
          if (this._connection.pendingSync === tracked) {
            this._connection.pendingSync = null;
          }
        });
        this._connection.pendingSync = tracked;
        return tracked;
      }
      return promise;
    }

    async _awaitPendingSync() {
      // A reconciliation may trigger another one (e.g. applying the remote content pauses / resumes the sync), so wait
      // until there's nothing left to reconcile.
      let promise = this._connection.pendingSync;
      while (promise) {
        try {
          await promise;
        } catch (e) {
          console.error('Failed to wait for the realtime synchronization.', e);
        }
        promise = this._connection.pendingSync;
      }
    }

    /**
     * Wait for the user to finish the IME composition. Programmatically ending a composition would commit the raw
     * pinyin (e.g. "dans" instead of "但是"), which is why we prefer to wait for the browser to commit the text.
     *
     * @param {number} timeout the maximum amount of time to wait, in milliseconds
     * @returns {Promise<boolean>} {@code true} if the composition ended, {@code false} if it timed out
     */
    async _waitForCompositionEnd(timeout) {
      const start = Date.now();
      while (this._isComposing && Date.now() - start < timeout) {
        await this._sleep(50);
      }
      return !this._isComposing;
    }

    /**
     * @param {Object} chainpad the ChainPad instance to wait for
     * @param {number} timeout the maximum amount of time to wait, in milliseconds
     * @returns {Promise<void>} a promise resolved when the given ChainPad instance has settled or after the timeout
     */
    _waitForSettle(chainpad, timeout) {
      return Promise.race([
        new Promise(resolve => chainpad.onSettle(resolve)),
        this._sleep(timeout)
      ]);
    }

    _sleep(delay) {
      return new Promise(resolve => {
        setTimeout(resolve, delay);
      });
    }

    async _flushUncommittedWork() {
      // Do not force the end of an active IME composition: it would commit and push the raw pinyin. Give the IME some
      // time to commit the text naturally instead. The save flow (see _prepareForSubmit) waits longer and only forces
      // the end of the composition when the user explicitly asked to save.
      if (this._isComposing) {
        const ended = await this._waitForCompositionEnd(1000);
        if (!ended) {
          return false;
        }
      }
      // Do nothing while the content is known to be out of sync (e.g. after a failed 3-way merge): pushing the local
      // content at this point would delete the changes made by the other collaborators.
      if (this._connection.mergeFailed) {
        return false;
      }
      // Resume the realtime sync (this applies the remote changes we deferred while paused) and wait for the
      // reconciliation to complete before pushing anything.
      this._endImeComposition();
      await this._awaitPendingSync();
      if (this._connection.status === ConnectionStatus.CONNECTED) {
        // Commit local changes right away (because they are debounced otherwise).
        this._onLocal();
        // Push commits to the server.
        this._connection.chainpad.sync();
        // Wait for acknowledgement, but don't block the save forever if the content channel doesn't settle (e.g. the
        // connection is unstable); in that case the save is submitted as is and the server will merge.
        await this._waitForSettle(this._connection.chainpad, 3000);
      }
      return true;
    }

    /**
     * @returns {boolean} {@code true} if the editor content is synchronized with the realtime document and the editor
     *   is not in the middle of an IME composition (i.e. it is safe to save the editor content as it is)
     */
    _isContentInSync() {
      return this._connection.status === ConnectionStatus.CONNECTED &&
        !this._isComposing &&
        !this._connection.mergeFailed &&
        !this._connection.pendingSync &&
        this._isEditorContentUpToDate();
    }

    /**
     * @returns {boolean} {@code true} if the editor DOM contains all the content that has been received so far (i.e.
     *   there is no remote change waiting to be applied). This is required before saving because on large pages the
     *   save channel can be ahead of the content channel: the version can be received before the corresponding content
     *   patch, and saving in between would submit a stale content.
     */
    _isEditorContentUpToDate() {
      const chainpad = this._connection.chainpad;
      if (!chainpad || typeof chainpad.getUserDoc !== 'function') {
        // Not connected to the realtime session yet.
        return true;
      }
      if (this._connection.lastAppliedContent === null ||
        this._connection.lastAppliedContent === undefined) {
        // We don't know yet what content has been applied to the editor (e.g. we just entered the protected mode after
        // a failed merge, or the content is being reloaded), so we can't consider the content as safe to save.
        return false;
      }
      try {
        return chainpad.getUserDoc() === this._connection.lastAppliedContent;
      } catch (e) {
        return false;
      }
    }

    /**
     * Make sure the editor content is synchronized with the realtime document before it is submitted. Saving a stale
     * editor content (e.g. while the realtime sync was paused during an IME composition) overwrites the changes made by
     * the other collaborators, so we first resume the sync and apply their changes.
     *
     * @param {Object} options the save options
     * @param {Element} [options.button] the save button that was clicked, if this is a manual save
     * @returns {Promise<boolean>} {@code false} if the save should be postponed (only for the auto-save)
     */
    _showSaveWaitingNotification() {
      const now = Date.now();
      if (now - this._saveWaitingNotificationAt < 4000) {
        return;
      }
      this._saveWaitingNotificationAt = now;
      this._editor.showNotification(Messages.saveWaitingForSync, 'info');
    }

    _showSaveWaitingForCompositionNotification() {
      const now = Date.now();
      if (now - this._saveCompositionNotificationAt < 4000) {
        return;
      }
      this._saveCompositionNotificationAt = now;
      this._editor.showNotification(Messages.saveWaitingForComposition, 'info');
    }

    _showSaveFailedNotification() {
      this._editor.showNotification(Messages.saveFailed, 'error');
    }

    async _prepareForSubmit({button} = {}) {
      const manual = !!button;
      const ready = await this._prepareCompositionForSave(manual);
      if (!ready) {
        return false;
      }
      // A failed 3-way merge leaves the local content diverged from the realtime document. We keep the local content
      // (and don't push it, to avoid deleting the remote changes) and let the server perform its own 3-way merge when
      // saving, based on the previous version that we have not advanced (see XWikiSaver#_updateState).
      if (this._connection.mergeFailed) {
        return true;
      }
      const flushed = await this._flushUncommittedWork();
      if (!flushed && !manual) {
        return false;
      }
      return this._finishSavePreparation(manual);
    }

    /**
     * Wait for the IME composition to end before saving. We never end an active composition programmatically (that
     * would commit the raw pinyin, e.g. "dans" instead of "但是"), we postpone the save instead: the saver retries it
     * and the user gets a notification explaining what we are waiting for.
     */
    async _prepareCompositionForSave(manual) {
      if (!this._isComposing) {
        return true;
      }
      if (manual) {
        this._showSaveWaitingForCompositionNotification();
      }
      const ended = await this._waitForCompositionEnd(manual ? 5000 : 1000);
      if (ended) {
        return true;
      }
      if (manual) {
        this._showSaveWaitingForCompositionNotification();
      }
      return false;
    }

    async _finishSavePreparation(manual) {
      // Wait for the content to be fully synchronized (a remote patch may be in the middle of being applied, in which
      // case the sync is paused and the editor content is not safe to save yet).
      if (manual && !this._isContentInSync()) {
        this._showSaveWaitingNotification();
      }
      const synchronized = await this._waitForContentInSync(manual ? 5000 : 1000);
      if (synchronized) {
        // The content is synchronized: give the saver the chance to advance the previous version now (if the content of
        // the latest saved version has been received). This lets the server skip its 3-way merge, and thus avoids
        // unnecessary merge conflict dialogs, while the strict confirmation still prevents silent overwrites.
        this._saver?.refreshVersion?.();
      }
      if (!synchronized && manual) {
        // Don't submit a stale content: it would overwrite the changes of the other collaborators. The user can retry
        // once the synchronization completes (usually within a few hundred milliseconds).
        this._showSaveWaitingNotification();
      }
      return synchronized;
    }

    async _waitForContentInSync(timeout) {
      const deadline = Date.now() + timeout;
      while (!this._isContentInSync() && Date.now() < deadline) {
        await this._sleep(50);
        await this._awaitPendingSync();
      }
      return this._isContentInSync();
    }

    _scheduleLocalChangeHandling() {
      clearTimeout(this._localContentChangeTimeout);
      this._localContentChangeTimeout = setTimeout(this._onLocal.bind(this), 100);
    }

    _createToolbar() {
      this._connection.toolbar = new Toolbar({
        save: (...args) => this._saver?.save(...args),
        leave: () => Interface.getAllowRealtimeCheckbox().click(),
        cancel: () => this._onAbort(),
        selectUser: userId => {
          const editableContentLocation = this._editor.getContentWrapper().ownerDocument.defaultView.location;
          const baseHref = editableContentLocation.href.split('#')[0] || '';
          editableContentLocation.href = baseHref + '#rt-user-' + userId;
        }
      });
    }

    _addNetfluxChannelToSubmittedData() {
      // Indicate the Netflux channel used to synchronize the edited content when performing the HTML conversion (e.g.
      // when refreshing the content after a macro is inserted) in order to render the content using the effective
      // author associated with this channel (and thus prevent privilege escalation through script injection in the
      // realtime session).
      const convertHTMLListener = (event, conversionParams) => {
        conversionParams.netfluxChannel = this._channel;
      };
      $(document).on('xwiki:wysiwyg:convertHTML', convertHTMLListener);

      // Indicate the Netflux channel used to synchronize the edited content when saving the content.
      const fieldSet = this._connection.toolbar.getForm().querySelector('input[name=form_token]').parentNode;
      let netfluxChannelInput = fieldSet.querySelector(
        `input[name=netfluxChannel][data-for="${CSS.escape(this._editor.getFormFieldName())}"]`);
      if (!netfluxChannelInput) {
        netfluxChannelInput = document.createElement('input');
        netfluxChannelInput.setAttribute('type', 'hidden');
        netfluxChannelInput.setAttribute('name', 'netfluxChannel');
        netfluxChannelInput.dataset.for = this._editor.getFormFieldName();
        fieldSet.prepend(netfluxChannelInput);
      }
      netfluxChannelInput.value = this._channel;

      // Cleanup when we leave the realtime session.
      this._removeNetfluxChannelFromSubmittedData = () => {
        $(document).off('xwiki:wysiwyg:convertHTML', convertHTMLListener);
        netfluxChannelInput.value = '';
      };
    }

    /**
     * Update the channels keys for reconnecting WebSocket.
     */
    async _updateChannels() {
      const channels = await this._realtimeContext.updateChannels();
      this._channel = channels[EDITOR_TYPE] || this._channel;
      this._saverChannel = channels.saver || this._saverChannel;
      this._userDataChannel = channels.userData || this._userDataChannel;
      return channels;
    }

    _createAllowRealtimeCheckbox() {
      Interface.createAllowRealtimeCheckbox({
        checked: this._realtimeContext.realtimeEnabled,
        join: async () => {
          // We need to fetch the channels before we can connect to the realtime session because:
          // * the channels might have been closed since we left the realtime session
          // * the channels might have changed since we last connected to the realtime session
          // * the channels might not have been created yet because we started editing with realtime disabled.
          await this._updateChannels();
          await this._startRealtimeSync();
          // The standard edit toolbar (that triggered the join) is replaced with the realtime toolbar, so we have to
          // move the focus somewhere else, and the best candidate is the editor itself. The user can use the Tab key to
          // reach the edit toolbar.
          this._editor.focus();
        },
        leave: async () => {
          await this._onAbort();
          // The realtime toolbar (that triggered the leave) is replaced with the standard edit toolbar, so we have to
          // move the focus somewhere else, and the best candidate is the editor itself. The user can use the Tab key to
          // reach the edit toolbar again.
          this._editor.focus();
        }
      });
      this._editor.onBeforeDestroy(() => {
        // While editing in-place the editor can be destroyed without the page being reloaded.
        Interface.getAllowRealtimeCheckbox().off();
      });
    }

    async _createSaver(info) {
      // Remember the last saved content in order to be able to restore unsaved changes in case the user leaves the edit
      // mode or closes the browser tab / window without saving.
      this._connection.lastSavedContent = this._patchedEditor.getHyperJSON({force: true}) || '{}';
      this._saver = await new Saver({
        // Edit form ID.
        formId: RealtimeEditor._getFormId(),
        userName: this._realtimeContext.user.sessionId,
        network: info.network,
        channel: this._saverChannel,
        // The saver uses this callback to decide if it can safely tell the server that the latest version was seen.
        // Advancing the previous version while the editor content is not synchronized with the realtime document would
        // make the server skip its merge conflict detection and silently overwrite the changes of the coeditors.
        isContentInSync: () => this._isContentInSync(),
        // The user pressed Ctrl+S / Done while a save was already in progress: tell them that their save request is
        // queued and will run once the current one completes.
        onSaveQueued: () => this._showSaveWaitingNotification(),
        // The save had to be postponed (e.g. the user is composing an IME word) and will be retried automatically.
        onSavePostponed: () => this._showSaveWaitingNotification(),
        // The save couldn't be performed after several attempts. Tell the user explicitly that their changes are still
        // in the editor (they were not saved), instead of letting them leave the page thinking that the save succeeded.
        onSaveFailed: () => this._showSaveFailedNotification(),
        // The content channel, used by the saver to verify that we have actually received the content that was saved by
        // another client before telling the server that we have seen the new version (causal version gating).
        getContentChainpad: () => this._connection.chainpad,
        // Before submitting the content, make sure that it is synchronized with the realtime document (e.g. apply the
        // remote changes that were deferred while the user was composing).
        beforeSubmit: options => this._prepareForSubmit(options),
        onLocalStatusChange: (localStatus) => {
          if (localStatus === 2 /* clean */) {
            // All local changes are saved. Remember this version of the content in order to be able to restore future
            // local changes in case the user leaves without saving.
            this._connection.lastSavedContent = this._connection.chainpad.getUserDoc();
            // No unsaved local changes to restore.
            sessionStorage.removeItem(this._sessionStorageKey);
          }
        },
        onStatusChange: this._connection.toolbar.onSaveStatusChange.bind(this._connection.toolbar),
        onCreateVersion: version => {
          version.author = Object.values(this._connection.userData).find(
            user => (user?.sessionId && user.sessionId === version.author) ||
              (user?.reference && user.reference === version.author?.reference)
          ) || version.author;
          this._connection.toolbar?.onCreateVersion(version);
        }
      }).toBeReady();
    }

    async _resetContent() {
      // The content is reloaded from the server (the user asked to reload, or the page was saved after a merge
      // conflict was resolved). Leave the "protected mode" that is entered after a failed 3-way merge, so that the
      // fresh content is pushed to the realtime session again; otherwise the collaboration would stay silent for the
      // rest of the session.
      this._exitMergeFailureProtection();
      const html = await $.get(xwikiDocument.getURL('get', $.param({
        xpage:'get',
        outputSyntax:'annotatedhtml',
        outputSyntaxVersion:'5.0',
        transformations:'macro',
        language: xwikiDocument.language
      })));
      this._hideChangesFromSaver(this._patchedEditor.setHTML(html, true));
    }

    /**
     * Reset the state that prevents the editor from pushing / applying changes after a failed 3-way merge. This is
     * called when the content is reloaded from the server, which is the only safe way to reconcile the local content
     * with the changes that couldn't be merged.
     */
    _exitMergeFailureProtection() {
      if (!this._connection.mergeFailed) {
        return;
      }
      console.debug('Leaving the protected mode entered after a failed 3-way merge.');
      this._connection.mergeFailed = false;
      this._connection.pendingSync = null;
      this._connection.lastAppliedContent = null;
    }

    async _hideChangesFromSaver(promise) {
      const contentModifiedLocally = this._saver.contentModifiedLocally;
      this._saver.contentModifiedLocally = () => {};
      try {
        await promise;
      } finally {
        this._saver.contentModifiedLocally = contentModifiedLocally;
      }
    }

    static _getFormId() {
      if (globalThis.XWiki.editor === 'wysiwyg') {
        if (globalThis.XWiki.contextaction === 'view') {
          return 'inplace-editing';
        } else {
          return 'edit';
        }
      } else {
        return 'inline';
      }
    }

    /**
     * This is called when someone joins or leaves the realtime collaboration session (in which case there is no user
     * data passed), or when someone's user data changes (in which case the new user data is passed).
     *
     * @param {Object} } userData the updated user data
     */
    _onUserDataChange(userData) {
      // If no new data (someone has just joined or left the channel), get the latest known values.
      this._connection.userData = userData = userData || this._connection.userData;
      const userDataJSON = JSON.stringify(userData);
      if (userDataJSON === this._connection.oldUserDataJSON) {
        // User data didn't change so the UI doesn't need to be updated.
        return;
      }
      this._connection.oldUserDataJSON = userDataJSON;

      // Update the list of users displayed on the toolbar.
      const users = this._connection.userList.users.filter(id => userData[id]).map(id => ({id, ...userData[id]}));
      this._connection.toolbar.onUserListChange(users);

      // Update the user caret indicators displayed on the side of the text area.
      const contentWrapper = this._editor.getContentWrapper();
      const contentWrapperTop = $(contentWrapper).offset().top;
      const ownerDocument = contentWrapper.ownerDocument;
      $(ownerDocument).find('.realtime-user-position').remove();
      users.filter(user => user['cursor_' + EDITOR_TYPE]).forEach(user => {
        // Set the user position.
        const element = ownerDocument.evaluate(user['cursor_' + EDITOR_TYPE], contentWrapper, null,
          XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
        if (element) {
          const top = $(element).offset().top - contentWrapperTop;
          $('<img/>').attr({
            class: 'realtime-user-position',
            id: 'rt-user-' + user.id,
            src: user.avatar,
            alt: user.name,
            title: user.name
          }).css({
            // Use the default top value (which is normally the top padding of the rich text area) if the element
            // holding the caret has 0 or negative top value (this can happen for instance if the caret is directly
            // under the root element, e.g. the BODY element for the standalone edit mode).
            top: top > 0 ? top + 'px' : ''
          }).insertAfter($(contentWrapper));
        } else {
          // The element might be missing because the content update was slower than the user data update. We should try
          // again next time, even if the user data doesn't change, because the content might change.
          this._connection.oldUserDataJSON = null;
        }
      });
    }

    _getRealtimeOptions() {
      return {
        // Start from the last known remote content, if we were previously connected, in order to force a merge if there
        // are local changes (otherwise the remote content may be overwritten by the local content).
        initialState: this._connection.remoteContentBeforeDisconnect ||
          this._patchedEditor.getHyperJSON({force: true}) || '{}',
        websocketURL: this._realtimeContext.webSocketURL,
        userName: this._realtimeContext.user.sessionId,
        channel: this._channel,
        crypto: Crypto,
        network: this._realtimeContext.network,

        // Operational Transformation
        // The synchronization is done on JSON so we need to make sure the output of the synchronization is always
        // valid JSON.
        patchTransformer: ChainPad.NaiveJSONTransformer,

        validateContent: (content) => {
          try {
            JSON.parse(content || '{}');
            return true;
          } catch (e) {
            console.error("Failed to parse JSON content, rejecting patch.", {
              content,
              error: e
            });
            return false;
          }
        },

        onInit: this._onInit.bind(this),
        onReady: this._onReady.bind(this),
        onLocal: this._onLocal.bind(this),
        onRemote: this._onRemote.bind(this),
        onConnectionChange: this._onConnectionChange.bind(this),
        beforeReconnecting: this._beforeReconnecting.bind(this)
      };
    }

    _onInit(info) {
      // List of users still connected to the channel (server IDs).
      this._connection.userList = info.userList;
      this._connection.toolbar.onConnectionStatusChange(1 /* connecting */, info.myID);
      // When someone leaves, if they used Save&View, it removes the lock from the document. We're going to add it
      // again to be sure new users will see the lock page and be able to join.
      let oldUsers = structuredClone(info.userList.users || []);
      info.userList.change.push(() => {
        if (info.userList.length) {
          // If someone has left, try to get the lock.
          if (oldUsers.some(user => !info.userList.users.includes(user))) {
            this.lockDocument();
          }
          oldUsers = structuredClone(info.userList.users || []);
        }
      });
    }

    async _onReady(info) {
      if (this._connection.status !== ConnectionStatus.CONNECTING) {
        return;
      }

      try {
        await this._initializeRealtimeSession(info);
      } catch (error) {
        // Failing to initialize the session (e.g. because the user data or saver channel can't be joined) would leave
        // the editor stuck in the "connecting" state, with the save buttons disabled and the content read-only. Fall
        // back to single editing instead, after telling the user that their changes must be saved.
        console.error('Failed to initialize the real-time collaboration session.', error);
        await this._leaveRealtimeAfterConnectionIssue('reconnectFailed');
      }
    }

    /**
     * Initialize the real-time session once ChainPad is synchronized with the other collaborators.
     *
     * @param {Object} info the information about the real-time session
     */
    async _initializeRealtimeSession(info) {
      this._connection.chainpad = info.realtime;

      if (!this._connection.isOnReadyPreviouslyCalled) {
        this._connection.isOnReadyPreviouslyCalled = true;
        // Update the user list to link the wiki name to the user id.
        const userDataConfig = {
          myId: info.myId,
          user: this._realtimeContext.user,
          // Trigger user list change when user data changes. This will end up calling _onUserDataChange (see below).
          onChange: this._connection.userList.onChange,
          crypto: Crypto,
          editor: EDITOR_TYPE,
          getCursor: () => {
            // We take into account only the first selection range when showing the user cursor.
            let node = this._editor.getSelection()[0]?.startContainer;
            if (!node) {
              return '';
            }
            node = (node.nodeName === '#text') ? node.parentNode : node;
            return this._getXPath(node);
          }
        };

        this._connection.userData = await UserData.start(info.network, this._userDataChannel, userDataConfig);

        // Update the UI with the initial user data.
        this._onUserDataChange(this._connection.userData);

        // Update the list of users displayed on the toolbar and the user caret indicators displayed on the side of the
        // text area whenever someone joins or leaves the realtime collaboration session.
        this._connection.userList.change.push(this._onUserDataChange.bind(this));
      }

      await this._createSaver(info);

      this._clearConnectionWatchdog();
      this._hideConnectionProblemNotification();
      this._setConnectionStatus(ConnectionStatus.CONNECTED);
      await this._initializeContent(info);

      console.debug('Unlocking editor');
      this.setEditable(true);

      // Allow the user to leave the realtime editing session now that we're connected.
      Interface.getAllowRealtimeCheckbox().prop('disabled', false);

      this._connection.toolbar.onConnectionStatusChange(2 /* connected */, info.myId);
      this._connection.resolve(this);
    }

    async _initializeContent(info) {
      if (this._connection.remoteContentBeforeDisconnect) {
        // We were previously connected to the realtime session so we should perform a 3-way merge between the content
        // before we left (previous), the current local content (current) and the current remote content (next). We do
        // this in order to integrate the changes made outside the realtime session.
        //
        // Backup remoteContentBeforeDisconnect because _pauseRealtimeSync overwrites it.
        const remoteContentBeforeDisconnect = this._connection.remoteContentBeforeDisconnect;
        this._pauseRealtimeSync();
        // Restore remoteContentBeforeDisconnect.
        this._connection.remoteContentBeforeDisconnect = remoteContentBeforeDisconnect;
        // Perform the 3-way merge (if needed).
        await this._resumeRealtimeSync();
      } else {
        // Use the remote content as the initial content, since this is the first time we connect.
        await this._onRemote(info);
      }

      this._connection.editHistory = new EditHistory(this._patchedEditor);
    }

    _onLocal(localContent) {
      if (this._connection.mergeFailed) {
        // The local content is diverged from the realtime document (a 3-way merge failed). Pushing it now would delete
        // the remote changes, so wait for the user to save (the server will merge) and reload the page.
        return;
      }
      if (this._isComposing) {
        // Never push the content while an IME composition is in progress: the composed DOM contains the raw pinyin,
        // which must not be sent to the other collaborators. The content is pushed when the composition ends (see
        // _endImeComposition). Mark it as dirty so that the save status stays accurate.
        this._saver?.contentModifiedLocally();
        return;
      }
      if (this._connection.status !== ConnectionStatus.CONNECTED) {
        if (this._isComposing) {
          // The content is changing while the realtime sync is paused during an IME composition. Mark the content as
          // dirty so that the auto-save is not silently disabled (which made users lose the text they had typed). The
          // actual save waits for the composition to end and for the content to be synchronized (see
          // _prepareForSubmit).
          this._saver?.contentModifiedLocally();
        }
        return;
      }
      const content = this._getContentToPush(localContent);
      if (content === this._connection.chainpad.getUserDoc()) {
        // Nothing changed.
        return;
      }
      this._pushLocalContent(content);
    }

    /**
     * @param {string} [localContent] the content to push, or {@code undefined} to read it from the editor
     * @returns {string} the content to push to the realtime session
     */
    _getContentToPush(localContent) {
      if (typeof localContent !== 'string') {
        // Get the local content from the editor. This is the actual editor content, so it's a valid cache.
        const content = this._getLocalContent();
        this._patchedEditor.setCachedHyperJSON(content);
        return content;
      }
      // The content can be the result of a 3-way merge (see _resumeRealtimeSync), in which case it is not yet
      // reflected in the editor DOM, so we can't cache it as the editor content.
      this._patchedEditor.invalidateCache();
      return localContent;
    }

    _pushLocalContent(localContent) {
      console.debug('Push local content: ' + contentForLog(localContent));
      this._connection.chainpad.contentUpdate(localContent);
      this._saver.contentModifiedLocally();
      const remoteContent = this._connection.chainpad.getUserDoc();
      this._connection.lastAppliedContent = remoteContent;
      if (remoteContent !== localContent) {
        console.warn('Unexpected remote content after synchronization: ', {
          expected: contentSummary(localContent),
          actual: contentSummary(remoteContent),
          diff: ChainPad.Diff.diff(localContent, remoteContent)
        });
      }
    }

    _getLocalContent() {
      if (this._connection.editHistory) {
        // Also save the current state in the edit history.
        try {
          return this._connection.editHistory.saveState(/* local change */ true);
        } catch (e) {
          console.error("Failed to save the current state in the edit history.", e);
          // Fall back to getting the content directly from the editor.
        }
      }

      return this._patchedEditor.getHyperJSON({force: true});
    }

    async _onRemote(info) {
      if (this._connection.mergeFailed) {
        // Keep the local content untouched after a failed 3-way merge; applying the remote content would silently
        // discard the local changes.
        return;
      }

      const remoteContent = info.realtime.getUserDoc();
      console.debug("Received remote content: " + contentForLog(remoteContent));

      if (this._applyIncrementalRemote(remoteContent)) {
        return;
      }
      if (this._isComposing) {
        // The remote change touches the text being composed, or it is not a simple text change: replacing the text node
        // or moving the selection would cancel the composition and commit the raw pinyin.
        this._deferRemoteDuringComposition();
        return;
      }
      if (this._connection.status === ConnectionStatus.CONNECTED) {
        await this._applyRemoteContent(remoteContent);
      }
    }

    /**
     * Apply the remote change through the incremental text channel if possible.
     *
     * @param {string} remoteContent the new remote content
     * @returns {boolean} {@code true} if the change has been applied
     */
    _applyIncrementalRemote(remoteContent) {
      if (this._connection.status !== ConnectionStatus.CONNECTED ||
        !this._patchedEditor.tryApplyTextOnlyChange(this._connection.lastAppliedContent, remoteContent)) {
        this._connection.incremental.fallback++;
        return false;
      }
      this._connection.incremental.applied++;
      this._afterRemoteApplied(remoteContent, /* fast */ true);
      return true;
    }

    /**
     * Pause the synchronization until the composition ends, because the remote change can't be applied without
     * cancelling it. The content that we have applied is the base of the 3-way merge performed when the composition
     * ends.
     */
    _deferRemoteDuringComposition() {
      if (this._connection.status === ConnectionStatus.CONNECTED) {
        this._pauseRealtimeSync();
        this._connection.remoteContentBeforeDisconnect = this._connection.lastAppliedContent;
      }
      this._connection.composition.remoteDeferred++;
      this._connection.deferredRemote = true;
    }

    async _applyRemoteContent(remoteContent) {
      // We have to pause the realtime sync while we apply remote changes because reloading the content (e.g. when a
      // rendering macro is inserted or updated) and restoring the selection are asynchronous operations (macros have to
      // be rendered server-side and selection restore uses a Web Worker to perform the diff).
      this._pauseRealtimeSync();
      try {
        // Build a DOM from HyperJSON, diff and patch the editor, then wait for the widgets to be ready (in case they
        // had to be reloaded, e.g. rendering macros have to be rendered server-side).
        await this._patchedEditor.setHyperJSON(remoteContent);
        this._afterRemoteApplied(remoteContent);
      } finally {
        await this._resumeRealtimeSync();
      }
    }

    _afterRemoteApplied(remoteContent, fast) {
      this._connection.lastAppliedContent = remoteContent;
      if (fast) {
        this._afterIncrementalRemoteApplied(remoteContent);
        return;
      }
      // Saving the remote change in the edit history also serializes the content, so reuse the result instead of
      // serializing the (possibly large) content a second time. Without the edit history we have to serialize the
      // content ourselves in order to detect any difference between what the editor actually contains and the remote
      // content (the editor can normalize the DOM). If the composition started while the remote change was being
      // applied (e.g. during the asynchronous macro refresh), postpone the history update to avoid touching the DOM
      // selection markers while composing.
      let localContent;
      if (this._isComposing) {
        this._connection.deferredRemoteHistory = true;
        localContent = this._patchedEditor.getHyperJSON({force: true});
      } else {
        localContent = this._connection.editHistory?.saveState(/* local change */ false) ||
          this._patchedEditor.getHyperJSON({force: true});
      }
      // The content of the editor is now in sync with the remote content, so cache the serialization for the
      // operations that follow (e.g. resuming the realtime sync).
      if (this._isComposing) {
        // The composition text can still change after this point; don't cache a serialization that may become stale.
        this._patchedEditor.invalidateCache();
      } else {
        this._patchedEditor.setCachedHyperJSON(localContent);
      }
      if (localContent !== remoteContent) {
        console.warn("Unexpected local content after synchronization: ", {
          expected: contentSummary(remoteContent),
          actual: contentSummary(localContent),
          diff: ChainPad.Diff.diff(remoteContent, localContent),
        });
      }

      // User data is synchronized through a different channel than the edited content, which means that user data
      // updates can be received before content updates. We can't update the user caret indicators if the content is
      // not yet synchronized because the target elements might be missing. For this reason we trigger a user data
      // update after receiving a remote content update. This, in turn, will trigger a UI update only if the user data
      // actually changed since the last UI update. Skip it while composing to avoid any unnecessary DOM churn.
      if (!this._isComposing) {
        this._onUserDataChange();
      } else {
        this._connection.deferredUserDataUpdate = true;
      }
    }

    /**
     * Update the edit history and the collaborators' carets after an incremental text update. The DOM has already been
     * updated (and the content cached) by the fast path.
     *
     * @param {string} remoteContent the new remote content
     */
    _afterIncrementalRemoteApplied(remoteContent) {
      if (this._isComposing) {
        // Never touch the DOM (selection markers, history) while the user is composing: this is done when the
        // composition ends.
        this._connection.deferredRemoteHistory = true;
        this._connection.deferredUserDataUpdate = true;
        return;
      }
      this._connection.editHistory?.saveState(/* local change */ false);
      this._patchedEditor.setCachedHyperJSON(remoteContent);
      this._onUserDataChange();
    }

    _onConnectionChange(info) {
      console.debug('Connection status: ' + info.state);
      // Whether we are waiting for the connection to be restored or for the session to be rejoined, we must not wait
      // forever: the user needs to be able to continue editing alone if the connection can't be restored.
      this._armConnectionWatchdog();
      if (info.state) {
        // Reconnecting.
        this._connection.toolbar.onConnectionStatusChange(1 /* connecting */, info.myId);
      } else {
        // Temporarily disconnected.
        // The internal state is set to 'connecting' because 'disconnected' is used when the user leaves the realtime
        // session. We show 'Disconnected' on the toolbar to indicate that the user is offline.
        this._setConnectionStatus(ConnectionStatus.CONNECTING);
        this._connection.toolbar.onConnectionStatusChange(0 /* disconnected */);
        // Disable the editor while we're disconnected because ChainPad doesn't support very well merging changes made
        // offline, especially if we stay offline for a long time.
        this.setEditable(false);
      }
    }

    async _beforeReconnecting(callback) {
      try {
        await this._rejoinRealtimeSession(callback);
      } catch (error) {
        // If we don't call the callback then the Netflux client waits forever before rejoining the session, and the
        // editor stays in the "connecting" state (read-only content, disabled save buttons) with no way out other than
        // reloading the page. Fall back to single editing instead, after telling the user that their changes must be
        // saved.
        console.error('Failed to rejoin the real-time collaboration session.', error);
        await this._leaveRealtimeAfterConnectionIssue('reconnectFailed');
      }
    }

    /**
     * Rejoin the real-time session after the WebSocket connection was restored.
     *
     * @param {Function} callback the callback provided by the Netflux client, to be called when we're ready to rejoin
     */
    async _rejoinRealtimeSession(callback) {
      const oldChannel = this._channel;
      await this._updateChannelsWithRetry();
      if (this._channel === oldChannel) {
        // The Netflux channel used before the WebSocket connection closed is still available so we can still use it.
        callback(this._channel, this._patchedEditor.getHyperJSON({force: true}));
      } else {
        // The Netflux channels used before the WebSocket connection closed are not available anymore so we have to
        // abort the current realtime session and then rejoin using the new channels.
        await this._onAbort();

        // The editor was previously put in read-only mode when we got disconnected from the WebSocket (i.e. when
        // the WebSocket connection status changed, see above). The editor takes into account nested calls to
        // setReadOnly so we need to make sure the previous setEditable(false) has a corresponding call to
        // setEditable(true). The user won't be able to edit right away because the editor is put back in read-only
        // mode while we reconnect to the realtime session (in _startRealtimeSync).
        this.setEditable(true);
        await this._startRealtimeSync();
      }
    }

    /**
     * Fetch the document channels, retrying a few times when the request fails. The failure is often transient (the
     * server may be restarting, or an intermediate proxy may have dropped the request), in which case retrying avoids
     * falling back to single editing for nothing.
     */
    async _updateChannelsWithRetry() {
      for (let attempt = 1; attempt <= CONNECTION.RECONNECT_ATTEMPTS; attempt++) {
        try {
          return await this._updateChannels();
        } catch (error) {
          if (attempt >= CONNECTION.RECONNECT_ATTEMPTS) {
            throw error;
          }
          const maxAttempts = CONNECTION.RECONNECT_ATTEMPTS;
          console.warn(`Failed to retrieve the document channels (attempt ${attempt}/${maxAttempts}), retrying...`,
            error);
          await this._sleep(CONNECTION.RECONNECT_RETRY_DELAY * attempt);
        }
      }
      return undefined;
    }

    /**
     * (Re)start the watchdog used to detect that the connection to the real-time session is stuck. The real-time
     * session can silently stay in the "connecting" state (e.g. when rejoining the session fails) which leaves the user
     * unable to edit or save, with no other way out than reloading the page.
     */
    _armConnectionWatchdog() {
      this._clearConnectionWatchdog();
      this._connectionWatchdog = setTimeout(() => this._onConnectionTimeout(), CONNECTION.TIMEOUT);
    }

    _clearConnectionWatchdog() {
      if (this._connectionWatchdog) {
        clearTimeout(this._connectionWatchdog);
        this._connectionWatchdog = null;
      }
    }

    _onConnectionTimeout() {
      this._connectionWatchdog = null;
      if (!this._connection || this._connection.status !== ConnectionStatus.CONNECTING) {
        // The connection was restored (or the user left the session) in the meantime.
        return;
      }
      console.warn('Timed out while connecting to the real-time collaboration session.');
      this._showConnectionProblemNotification('connectionTimeout', {
        actionKey: 'continueWithoutRealtime',
        onAction: () => {
          this._leaveRealtimeAfterConnectionIssue('singleEditingFallback');
        }
      });
    }

    /**
     * Leave the real-time session (fall back to single editing) when the connection can't be restored, and tell the
     * user that the changes must be saved.
     *
     * @param {string} messageKey the key of the message to display after leaving the real-time session
     */
    async _leaveRealtimeAfterConnectionIssue(messageKey) {
      this._clearConnectionWatchdog();
      // Leaving the session can block (e.g. because pushing the last changes to the other collaborators waits for a
      // connection that is not available anymore), so we don't rely on it to restore the editor: the user must be able
      // to continue editing and save no matter what.
      const left = await Promise.race([
        this._onAbort().then(() => true, error => {
          console.error('Failed to leave the real-time collaboration session.', error);
          return false;
        }),
        this._sleep(CONNECTION.LEAVING_TIMEOUT).then(() => false)
      ]);
      if (!left) {
        this._restoreSingleEditing();
      }
      this._showConnectionProblemNotification(messageKey);
    }

    /**
     * Restore the editor state (single editing) when leaving the real-time session didn't complete, so that the user is
     * not left with a read-only editor and disabled save buttons.
     */
    _restoreSingleEditing() {
      console.warn('Leaving the real-time collaboration session took too long, restoring the standard editor.');
      this._quietly('Failed to destroy the real-time edit toolbar.',
        () => this._connection.toolbar?.destroy());
      this._quietly('Failed to reset the real-time collaboration checkbox.',
        () => Interface.getAllowRealtimeCheckbox().prop('checked', false));
      this._setConnectionStatus(ConnectionStatus.DISCONNECTED);
      this.setEditable(true);
    }

    _quietly(errorMessage, action) {
      try {
        action();
      } catch (error) {
        console.error(errorMessage, error);
      }
    }

    /**
     * Display a persistent notification about a problem with the connection to the real-time session. The notification
     * is dismissed when the user clicks on it. It may contain an action link so that the user can continue editing
     * alone instead of being stuck.
     *
     * @param {string} messageKey the key of the message to display
     * @param {Object} [options] the options
     * @param {string} [options.actionKey] the key of the message used as the label of the action link
     * @param {Function} [options.onAction] the function to call when the action link is clicked
     */
    _showConnectionProblemNotification(messageKey, {actionKey, onAction} = {}) {
      this._hideConnectionProblemNotification();
      const message = Messages[messageKey] || messageKey;
      if (!globalThis.XWiki?.widgets?.Notification) {
        console.warn(message);
        return;
      }
      const content = document.createElement('span');
      content.textContent = message;
      if (actionKey && typeof onAction === 'function') {
        content.append(' ', this._createConnectionProblemAction(actionKey, onAction));
      }
      this._connectionProblemNotification = new XWiki.widgets.Notification(content, 'warning', {timeout: 0});
    }

    _createConnectionProblemAction(labelKey, onAction) {
      const action = document.createElement('a');
      action.href = '#';
      action.className = 'realtime-connection-problem-action';
      action.textContent = Messages[labelKey] || labelKey;
      action.addEventListener('click', event => {
        // Don't let the notification close itself (clicking on a notification hides it) because the action replaces it
        // with another message.
        event.preventDefault();
        event.stopPropagation();
        onAction();
      });
      return action;
    }

    _hideConnectionProblemNotification() {
      this._connectionProblemNotification?.hide();
      delete this._connectionProblemNotification;
    }

    async _onAbort() {
      this._clearConnectionWatchdog();
      this._hideConnectionProblemNotification();
      switch (this._connection.status) {
        case ConnectionStatus.DISCONNECTED:
          // We already left the realtime session.
          return;
        case ConnectionStatus.CONNECTING:
          // The editor has been put in read-only mode before we attempted to (re)connect to the realtime session. We
          // need to restore the editable state before aborting the realtime session, in order to leave the editor in
          // the state it was before we initiated the connection.
          this.setEditable(true);
          break;
        case ConnectionStatus.PAUSED:
        case ConnectionStatus.CONNECTED:
          // Avoid losing uncommitted work when leaving the realtime session.
          await this._flushUncommittedWork();
          break;
      }

      console.debug("Aborting the realtime session!");
      this._setConnectionStatus(ConnectionStatus.DISCONNECTED);

      // Remove all event listeners.
      this._connection.listeners.forEach(listener => listener.removeListener());

      // Stop the realtime content synchronization (leave the WYSIWYG editor Netflux channel associated with the edited
      // document field).
      this._connection.realtimeInput.stop();

      // Notify the others that we're editing offline (outside of the realtime session).
      this._realtimeContext.setRealtimeEnabled(false);

      // Stop the autosave (and leave the saver Netflux channel associated with the edited document).
      await this._saver?.stop();

      // Revert to the default edit history, which doesn't distinguish between local and remote changes.
      this._connection.editHistory?.destroy();

      // Remove the realtime edit toolbar.
      this._connection.toolbar.destroy();

      // Stop receiving user caret updates (leave the user data Netflux channel associated with the edited document).
      this._connection.userData.stop?.();
      // Remove the user caret indicators (note that the toolbar is already destroyed, so there are no users displayed
      // there anymore).
      this._onUserDataChange({});

      // Make sure the Allow Realtime Collaboration checkbox matches the connection state.
      Interface.getAllowRealtimeCheckbox().prop('checked', false);

      // Don't include the channel in the submitted data if we're not connected to the realtime session.
      this._removeNetfluxChannelFromSubmittedData();

      // Typing tests require the realtime session to be active.
      delete globalThis.easyTest;

      // Cleanup the connection data and prepare for the case the user decides to rejoin the realtime session.
      this._connection = {
        status: ConnectionStatus.DISCONNECTED,
        composition: {starts: 0, ends: 0, updates: 0, missingEnds: 0, remoteDeferred: 0, selectionRestoreSkipped: 0},
        // Incremental text channel counters (diagnostics).
        incremental: {applied: 0, fallback: 0},
        remoteContentBeforeDisconnect: this._connection.remoteContentBeforeDisconnect,
        mergeFailed: false,
        pendingSync: null,
        lastAppliedContent: null
      };
    }

    _pauseRealtimeSync() {
      if (this._connection.status === ConnectionStatus.CONNECTED) {
        // Remember the version that the editor content is based on, so that we can go back to it if the content can't
        // be reconciled with the remote content when the sync resumes (a failed 3-way merge must not make the server
        // think that we have seen a version whose content we don't have).
        this._connection.versionBeforePause = xwikiDocument.version;
        this._setConnectionStatus(ConnectionStatus.PAUSED);
        this._connection.pauseDepth = 1;
      } else if (this._connection.status === ConnectionStatus.PAUSED) {
        this._connection.pauseDepth++;
      }
    }

    _resumeRealtimeSync() {
      return this._trackPendingSync(this._doResumeRealtimeSync());
    }

    async _doResumeRealtimeSync() {
      if (this._connection.status !== ConnectionStatus.PAUSED || --this._connection.pauseDepth !== 0) {
        return;
      }
      if (this._isComposing) {
        // A deferred resume (e.g. the editor unlock handler) must not re-enable the realtime sync while the user is
        // composing. Keep one pause in place; _endImeComposition() will resume it.
        this._connection.pauseDepth = 1;
        return;
      }
      this._setConnectionStatus(ConnectionStatus.CONNECTED);
      this._connection.resumes = (this._connection.resumes || 0) + 1;
      await this._reconcileAfterPause();
      // The local content is now synchronized with the realtime document, so it's safe to tell the other clients (and
      // the server, on save) that we have seen the latest version.
      this._saver?.refreshVersion?.();
    }

    /**
     * Reconcile the local content with the content received while the realtime sync was paused. The local content is
     * kept when the 3-way merge fails, in which case the save relies on the server-side merge (which is why the
     * previous version must not be advanced).
     */
    async _reconcileAfterPause() {
      const previousContent = this._connection.remoteContentBeforeDisconnect;
      const remoteContent = this._connection.chainpad.getUserDoc();
      const localContent = this._patchedEditor.getHyperJSON();
      if (remoteContent === previousContent) {
        // We didn't receive any remote changes while the realtime sync was paused.
        if (localContent !== previousContent) {
          // The local content has changed while the realtime sync was paused (e.g. because one of the inserted macros
          // is editable in-place and its rendering added nested editable areas).
          this._onLocal();
        }
        return;
      }
      if (localContent === previousContent) {
        // The local content didn't change while the realtime sync was paused, but we received remote changes.
        await this._onRemote({realtime: this._connection.chainpad});
        return;
      }
      if (localContent !== remoteContent) {
        await this._mergeAndApply(previousContent, remoteContent, localContent);
      }
    }

    async _mergeAndApply(previousContent, remoteContent, localContent) {
      console.debug('Performing 3-way merge: ', {
        previous: contentSummary(previousContent),
        next: contentSummary(remoteContent),
        current: contentSummary(localContent)
      });
      const merged = this._merge(previousContent, remoteContent, localContent);
      if (merged === null) {
        this._connection.mergeFailed = true;
        this._connection.lastMergeFailed = true;
        // Go back to the version that the local content is based on: the server must not skip its merge conflict
        // detection when we save the (kept) local content.
        if (this._connection.versionBeforePause) {
          xwikiDocument.update({
            version: this._connection.versionBeforePause,
            modified: Date.now(),
            isNew: false
          });
        }
        console.error('Failed to reconcile the local content with the remote content. The local content is kept and ' +
          'the save will rely on the server-side merge.');
        this._editor.showNotification(Messages.syncConflict, 'warning');
        return;
      }
      this._onLocal(merged);
      await this._onRemote({realtime: this._connection.chainpad});
    }

    _merge(previous, next, current) {
      try {
        return Patches.merge(previous, next, current);
      } catch (error) {
        console.error('Failed to perform 3-way merge: ', {
          error,
          previous: contentSummary(previous),
          next: contentSummary(next),
          current: contentSummary(current)
        });
        this._connection.lastMergeFailed = true;
        // Don't keep the remote version: doing so silently discards the local changes. The caller is responsible for
        // keeping the local content and for relying on the server-side merge when saving.
        return null;
      }
    }

    _easyTest() {
      return TypingTest.testInput(
        () => this._editor.getContentWrapper()?.ownerDocument.defaultView.getSelection(),
        this._onLocal.bind(this)
      );
    }

    _getXPath(element) {
      let xpath = [];
      const root = this._editor.getContentWrapper();
      while (element && element.nodeType === Node.ELEMENT_NODE && element !== root) {
        let index = $(element.parentNode).children(element.tagName).index(element) + 1;
        // Specify the index only if it's not the first element of its kind.
        index = index > 1 ? '[' + index + ']' : '';
        xpath.push(element.tagName.toLowerCase() + index);
        element = element.parentNode;
      }
      // The returned XPath must be relative to the content wrapper because the HTML structure beyond that is different
      // for different edit modes (e.g. the standalone edit mode uses an iframe where the content wrapper is the BODY
      // element while the in-place edit mode uses a DIV element).
      if (element === root) {
        xpath.push('.');
      }
      // The path needs to start from the top-most element.
      xpath = xpath.reverse();
      return xpath.join('/');
    }  
  }

  // Keep the debug log in memory for diagnostics, but bound it: the realtime synchronization can produce many log
  // entries per second and some of them used to contain the whole edited content. Without a limit this grows into
  // hundreds of MB during a long collaboration session, which causes GC pauses and makes the editor feel slow.
  const MAX_DEBUG_LOG_ENTRIES = 1000;
  const MAX_DEBUG_LOG_STRING_LENGTH = 2000;
  const truncateLogArgument = value => {
    if (typeof value !== 'string' || value.length <= MAX_DEBUG_LOG_STRING_LENGTH) {
      return value;
    }
    return value.slice(0, MAX_DEBUG_LOG_STRING_LENGTH) + `... [${value.length} characters]`;
  };

  globalThis.REALTIME_DEBUG = globalThis.REALTIME_DEBUG || {};
  globalThis.REALTIME_DEBUG.verbose = globalThis.REALTIME_DEBUG.verbose || false;
  globalThis.REALTIME_DEBUG.logs = [];
  ['debug', 'error', 'info', 'log', 'trace', 'warn'].forEach(level => {
    const original = console[level];
    console[level] = function (...args) {
      original(...args);
      const logs = globalThis.REALTIME_DEBUG.logs;
      logs.push([level, ...args.map(truncateLogArgument)]);
      if (logs.length > MAX_DEBUG_LOG_ENTRIES) {
        logs.splice(0, logs.length - MAX_DEBUG_LOG_ENTRIES);
      }
    };
  });

  return RealtimeEditor;
});
