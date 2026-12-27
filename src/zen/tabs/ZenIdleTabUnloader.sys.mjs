// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  TabUnloader: "moz-src:///browser/components/tabbrowser/TabUnloader.sys.mjs",
  clearTimeout: "resource://gre/modules/Timer.sys.mjs",
  nsZenPeriodicTask: "resource:///modules/ZenPeriodicTask.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
});

XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "unloadAfterMinutes",
  "zen.tabs.unload-after-minutes",
  0,
  () => ZenIdleTabUnloader.onPrefChanged()
);

const MINUTE_MS = 60 * 1000;
const CHECK_INTERVAL_MS = MINUTE_MS;
const INPUT_QUERY_TIMEOUT_MS = 5000;

/**
 * Unloads background tabs that haven't been used for as long as
 * `zen.tabs.unload-after-minutes` says, 0 being never. Which tabs may be
 * unloaded at all (not those playing media, in a call, in picture-in-picture,
 * private...) is up to TabUnloader, which does the same under memory pressure.
 */
class nsZenIdleTabUnloader {
  #task = null;

  /**
   * When a tab was last seen doing something that keeps it loaded, so that one
   * isn't unloaded the moment its music or call ends.
   *
   * @type {WeakMap<MozTabbrowserTab, number>}
   */
  #lastBusy = new WeakMap();

  /** Called for every window, but there is a single schedule for all. */
  init() {
    if (this.#task) {
      return;
    }
    this.#task = new lazy.nsZenPeriodicTask(
      () => this.unloadIdleTabs(),
      CHECK_INTERVAL_MS
    );
    this.onPrefChanged();
  }

  uninit() {
    this.#task?.stop();
    this.#task = null;
  }

  get isRunning() {
    return !!this.#task?.isRunning;
  }

  onPrefChanged() {
    if (lazy.unloadAfterMinutes <= 0) {
      this.#task?.stop();
    } else if (this.#task && !this.#task.isRunning) {
      this.#task.start();
    }
  }

  /** Unloads every tab that has been idle for long enough. */
  async unloadIdleTabs() {
    if (lazy.unloadAfterMinutes <= 0) {
      return;
    }
    const candidates = await lazy.TabUnloader.getSortedTabs(
      lazy.unloadAfterMinutes * MINUTE_MS
    );
    const now = Date.now();
    for (const info of candidates) {
      if (!lazy.TabUnloader.isDiscardable(info)) {
        this.#lastBusy.set(info.tab, now);
      }
    }
    for (const info of candidates) {
      if (!lazy.TabUnloader.isDiscardable(info)) {
        continue;
      }
      try {
        await this.#maybeUnload(info);
      } catch (e) {
        console.error("Could not unload an idle tab:", e);
      }
    }
  }

  async #maybeUnload({ tab, gBrowser }) {
    if (!this.#isIdle(tab)) {
      return;
    }
    // Saves the state the tab is restored from.
    await gBrowser.prepareDiscardBrowser(tab);
    if (await this.#hasUnsavedInput(tab.linkedBrowser)) {
      return;
    }
    // The tab may have been used in the meantime.
    if (
      this.#isIdle(tab) &&
      !tab.soundPlaying &&
      gBrowser.discardBrowser(tab)
    ) {
      tab.updateLastUnloadedByTabUnloader();
    }
  }

  #isIdle(tab) {
    const minutes = lazy.unloadAfterMinutes;
    if (minutes <= 0 || tab.hasAttribute("zen-empty-tab")) {
      return false;
    }
    const copies = this.#syncedCopies(tab);
    if (
      !tab._zenContentsVisible &&
      copies.some(copy => copy._zenContentsVisible)
    ) {
      // The page is in another window, this one only has a blank placeholder.
      return false;
    }
    const lastUsed = Math.max(
      ...[tab, ...copies].map(copy =>
        Math.max(copy.lastAccessed || 0, this.#lastBusy.get(copy) || 0)
      )
    );
    return Date.now() - lastUsed >= minutes * MINUTE_MS;
  }

  /**
   * @param {MozTabbrowserTab} tab
   * @returns {MozTabbrowserTab[]} The same tab in the other windows.
   */
  #syncedCopies(tab) {
    if (!tab.id) {
      return [];
    }
    return Array.from(Services.wm.getEnumerator("navigator:browser"))
      .filter(win => win != tab.documentGlobal && !win.closed)
      .map(win => win.document.getElementById(tab.id))
      .filter(copy => copy?.linkedBrowser);
  }

  /**
   * @param {MozBrowser} browser
   * @returns {Promise<boolean>} Whether any frame holds unsaved input. A page
   *   that can't answer is taken to have some.
   */
  async #hasUnsavedInput(browser) {
    const contexts =
      browser.browsingContext?.getAllBrowsingContextsInSubtree() ?? [];
    const queries = contexts
      .filter(context => context.currentWindowGlobal)
      .map(context =>
        context.currentWindowGlobal.getActor("ZenTabUnload").hasUnsavedInput()
      );
    let timer;
    const timeout = new Promise(resolve => {
      timer = lazy.setTimeout(() => resolve([true]), INPUT_QUERY_TIMEOUT_MS);
    });
    try {
      return (await Promise.race([Promise.all(queries), timeout])).includes(
        true
      );
    } catch {
      return true;
    } finally {
      lazy.clearTimeout(timer);
    }
  }
}

export const ZenIdleTabUnloader = new nsZenIdleTabUnloader();
