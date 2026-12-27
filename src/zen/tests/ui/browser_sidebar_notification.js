/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { default: createSidebarNotification } = ChromeUtils.importESModule(
  "chrome://browser/content/zen-components/ZenSidebarNotification.mjs",
  { global: "current" }
);

const PROGRESS_BAR = ".zen-sidebar-notification-progress-bar";
const MAX_CHANGES_PER_SECOND = 5;

async function showNotification(autoHideMs) {
  const notification = createSidebarNotification({
    headingL10nId: "zen-sidebar-notification-updated-heading",
    autoHideMs,
    links: [
      {
        url: "https://example.com/",
        l10nId: "zen-sidebar-notification-updated",
        special: true,
        icon: "chrome://browser/skin/zen-icons/sparkles.svg",
      },
    ],
  });
  ok(notification, "The notification is created");
  await TestUtils.waitForCondition(
    () =>
      notification.shadowRoot?.querySelector(PROGRESS_BAR)?.getAnimations()
        .length,
    "The countdown starts"
  );
  return notification;
}

add_task(async function test_notification_does_not_change_every_frame() {
  const notification = await showNotification(15000);
  const special = notification.shadowRoot.querySelector("[special]");
  await TestUtils.waitForCondition(
    () => getComputedStyle(special).backgroundClip === "text",
    "The notification stylesheet is applied"
  );

  const animations = [...notification.shadowRoot.querySelectorAll("*")].flatMap(
    element => element.getAnimations()
  );
  for (const animation of animations) {
    const { target } = animation.effect;
    const properties = animation.effect
      .getKeyframes()
      .flatMap(keyframe => Object.keys(keyframe))
      .filter(name => name in target.style);
    const seen = new Set();
    animation.pause();
    for (let frame = 0; frame < 60; frame++) {
      animation.currentTime = (frame * 1000) / 60;
      const style = getComputedStyle(target);
      seen.add(properties.map(name => style[name]).join());
    }
    Assert.lessOrEqual(
      seen.size,
      MAX_CHANGES_PER_SECOND,
      `${target.className} changes at most ${MAX_CHANGES_PER_SECOND} times a second`
    );
  }

  notification.remove();
  await TestUtils.waitForCondition(
    () => !notification.isConnected,
    "The notification is removed"
  );
});

add_task(async function test_notification_hides_after_countdown() {
  const notification = await showNotification(600);
  const [countdown] = notification.shadowRoot
    .querySelector(PROGRESS_BAR)
    .getAnimations();
  notification.dispatchEvent(new MouseEvent("mouseenter"));
  is(countdown.playState, "paused", "Hovering pauses the countdown");
  notification.dispatchEvent(new MouseEvent("mouseleave"));
  await TestUtils.waitForCondition(
    () => !notification.isConnected,
    "The notification hides when the countdown ends"
  );
});
