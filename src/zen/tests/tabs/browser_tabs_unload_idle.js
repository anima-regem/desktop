/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ZenIdleTabUnloader } = ChromeUtils.importESModule(
  "resource:///modules/zen/ZenIdleTabUnloader.sys.mjs"
);

const PREF = "zen.tabs.unload-after-minutes";
const MINUTE_MS = 60 * 1000;
const PAGE = "https://example.com/document-builder.sjs?html=";

async function openTab(html = "<p>Hello</p>") {
  return BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    PAGE + encodeURIComponent(html)
  );
}

/** Moves on to another tab, then pretends that was `minutes` ago. */
async function leaveTab(tab, minutes = 31) {
  if (tab.selected) {
    await BrowserTestUtils.switchTab(gBrowser, gBrowser.tabs[0]);
  }
  tab.updateLastAccessed(Date.now() - minutes * MINUTE_MS);
}

function isLoaded(tab) {
  return !!tab.linkedPanel;
}

async function typeInto(tab, selector, text = "draft") {
  await SpecialPowers.spawn(tab.linkedBrowser, [selector], sel => {
    content.document.querySelector(sel).focus();
  });
  for (const key of text) {
    await BrowserTestUtils.synthesizeKey(key, {}, tab.linkedBrowser);
  }
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      [PREF, 30],
      ["media.autoplay.default", 0],
      ["media.autoplay.blocking_policy", 0],
    ],
  });
});

add_task(async function test_unloads_idle_tab_and_reloads_on_select() {
  const tab = await openTab();
  const url = tab.linkedBrowser.currentURI.spec;

  await ZenIdleTabUnloader.unloadIdleTabs();
  ok(isLoaded(tab), "The selected tab stays loaded");

  await leaveTab(tab, 29);
  await ZenIdleTabUnloader.unloadIdleTabs();
  ok(isLoaded(tab), "A tab used more recently than the limit stays loaded");

  await leaveTab(tab);
  await ZenIdleTabUnloader.unloadIdleTabs();
  ok(!isLoaded(tab), "A tab unused for longer than the limit is unloaded");

  const restored = BrowserTestUtils.waitForEvent(tab, "SSTabRestored");
  await BrowserTestUtils.switchTab(gBrowser, tab);
  await restored;
  is(tab.linkedBrowser.currentURI.spec, url, "Going back to it reloads it");

  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_follows_the_setting() {
  const tab = await openTab();
  await leaveTab(tab, 100);
  ok(ZenIdleTabUnloader.isRunning, "Tabs are checked while the setting is on");

  await SpecialPowers.pushPrefEnv({ set: [[PREF, 0]] });
  ok(!ZenIdleTabUnloader.isRunning, "Nothing is scheduled once turned off");
  await ZenIdleTabUnloader.unloadIdleTabs();
  ok(isLoaded(tab), "Nothing is unloaded while turned off");
  await SpecialPowers.popPrefEnv();
  ok(ZenIdleTabUnloader.isRunning, "Turning it back on resumes the checks");

  await SpecialPowers.pushPrefEnv({ set: [[PREF, 120]] });
  await ZenIdleTabUnloader.unloadIdleTabs();
  ok(isLoaded(tab), "A longer limit is respected");
  await SpecialPowers.popPrefEnv();

  await ZenIdleTabUnloader.unloadIdleTabs();
  ok(!isLoaded(tab), "The original limit applies again");
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_keeps_tab_playing_audio() {
  const tab = await openTab();
  const playing = BrowserTestUtils.waitForAttribute("soundplaying", tab);
  await SpecialPowers.spawn(tab.linkedBrowser, [], () => {
    const context = new content.AudioContext();
    const oscillator = context.createOscillator();
    oscillator.connect(context.destination);
    oscillator.start();
    content.wrappedJSObject.audioContext = context;
  });
  await playing;

  await leaveTab(tab);
  await ZenIdleTabUnloader.unloadIdleTabs();
  ok(isLoaded(tab), "A tab playing audio stays loaded");

  await SpecialPowers.spawn(tab.linkedBrowser, [], () =>
    content.wrappedJSObject.audioContext.close()
  );
  await BrowserTestUtils.waitForAttributeRemoval("soundplaying", tab);
  await ZenIdleTabUnloader.unloadIdleTabs();
  ok(isLoaded(tab), "It isn't unloaded as soon as the audio ends");
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_keeps_tab_in_a_call() {
  const tab = await openTab();
  await SpecialPowers.spawn(tab.linkedBrowser, [], async () => {
    const win = content.wrappedJSObject;
    win.eval(`
      window.connect = async () => {
        const [a, b] = [new RTCPeerConnection(), new RTCPeerConnection()];
        window.peers = [a, b];
        a.onicecandidate = e => b.addIceCandidate(e.candidate);
        b.onicecandidate = e => a.addIceCandidate(e.candidate);
        const opened = new Promise(r => {
          a.createDataChannel("call").onopen = r;
        });
        await a.setLocalDescription();
        await b.setRemoteDescription(a.localDescription);
        await b.setLocalDescription();
        await a.setRemoteDescription(b.localDescription);
        await opened;
      };
    `);
    await win.connect();
  });

  await leaveTab(tab);
  await ZenIdleTabUnloader.unloadIdleTabs();
  ok(isLoaded(tab), "A tab in a call stays loaded");
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_keeps_tab_with_unsaved_input() {
  const cases = [
    ["a text field", "<input id=field>"],
    ["a text area", "<textarea id=field></textarea>"],
    ["an editable element", "<div id=field contenteditable></div>"],
    [
      "a field whose default follows its value",
      `<input id=field oninput="this.setAttribute('value', this.value)">`,
    ],
  ];
  for (const [name, html] of cases) {
    const tab = await openTab(html);
    await typeInto(tab, "#field");
    await leaveTab(tab);
    await ZenIdleTabUnloader.unloadIdleTabs();
    ok(isLoaded(tab), `A tab with text in ${name} stays loaded`);

    await SpecialPowers.spawn(tab.linkedBrowser, [], () => {
      const field = content.document.getElementById("field");
      field.removeAttribute("value");
      field.value = "";
      field.textContent = "";
    });
    await ZenIdleTabUnloader.unloadIdleTabs();
    ok(!isLoaded(tab), `It is unloaded once ${name} is empty again`);
    BrowserTestUtils.removeTab(tab);
  }
});

add_task(async function test_keeps_tab_with_unsaved_input_in_frame() {
  const frame =
    "https://example.org/document-builder.sjs?html=" +
    encodeURIComponent("<input id=field>");
  const tab = await openTab(`<iframe src="${frame}"></iframe>`);
  const [context] = tab.linkedBrowser.browsingContext.children;
  await SpecialPowers.spawn(context, [], () =>
    content.document.getElementById("field").focus()
  );
  await BrowserTestUtils.synthesizeKey("a", {}, context);

  await leaveTab(tab);
  await ZenIdleTabUnloader.unloadIdleTabs();
  ok(isLoaded(tab), "Input in a cross-origin frame keeps the tab loaded");
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_unloads_tab_with_nothing_to_lose() {
  const cases = [
    ["a value set by the page", "<input id=field value=default>", false],
    ["a search query", "<input type=search id=field>", true],
  ];
  for (const [name, html, type] of cases) {
    const tab = await openTab(html);
    if (type) {
      await typeInto(tab, "#field");
    }
    await leaveTab(tab);
    await ZenIdleTabUnloader.unloadIdleTabs();
    ok(!isLoaded(tab), `A tab with only ${name} is unloaded`);
    BrowserTestUtils.removeTab(tab);
  }
});
