/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ZenIdleTabUnloader } = ChromeUtils.importESModule(
  "resource:///modules/zen/ZenIdleTabUnloader.sys.mjs"
);

const HOUR_MS = 60 * 60 * 1000;

add_task(async function test_idle_time_is_shared_between_windows() {
  await SpecialPowers.pushPrefEnv({
    set: [["zen.tabs.unload-after-minutes", 30]],
  });
  await withNewTabAndWindow(async (tab, win) => {
    await TestUtils.waitForCondition(
      () =>
        !tab.hasAttribute("busy") &&
        tab.linkedBrowser.currentURI.spec == "https://example.com/",
      "The tab has loaded"
    );
    const copy = gZenWindowSync.getItemFromWindow(win, tab.id);

    tab.updateLastAccessed(Date.now() - HOUR_MS);
    copy.updateLastAccessed(Date.now());
    await ZenIdleTabUnloader.unloadIdleTabs();
    ok(tab.linkedPanel, "A tab just used in another window stays loaded");

    copy.updateLastAccessed(Date.now() - HOUR_MS);
    await ZenIdleTabUnloader.unloadIdleTabs();
    ok(!tab.linkedPanel, "A tab unused in every window is unloaded");

    await SimpleTest.promiseFocus(win);
    win.gBrowser.selectedTab = copy;
    await TestUtils.waitForCondition(
      () =>
        copy.linkedPanel &&
        copy.linkedBrowser.currentURI.spec == "https://example.com/",
      "It can still be opened from the other window"
    );
  });
  await SpecialPowers.popPrefEnv();
});
