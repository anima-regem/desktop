// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

/** Input types whose value is a choice or a button rather than typed text. */
const CHECKABLE_TYPES = new Set(["checkbox", "radio"]);

/**
 * Remembers which fields of a document the user has edited, so that the tab
 * isn't unloaded while one of them still holds something they would lose.
 */
export class ZenTabUnloadChild extends JSWindowActorChild {
  /** @type {nsIWeakReference[]} */
  #edited = [];

  handleEvent(event) {
    if (event.type != "input" || !event.isTrusted) {
      return;
    }
    // Fields inside of a shadow tree are retargeted to their host.
    let element = event.composedTarget;
    if (element.nodeType == element.DOCUMENT_NODE) {
      element = element.body;
    }
    if (!element || this.#edited.some(ref => ref.get() == element)) {
      return;
    }
    this.#edited = this.#edited.filter(ref => ref.get()?.isConnected);
    this.#edited.push(Cu.getWeakReference(element));
  }

  receiveMessage(message) {
    if (message.name == "ZenTabUnload:HasUnsavedInput") {
      return this.#edited.some(ref => this.#holdsInput(ref.get()));
    }
    return undefined;
  }

  #holdsInput(element) {
    if (!element?.isConnected) {
      return false;
    }
    switch (element.localName) {
      case "select":
        return true;
      case "input":
        if (CHECKABLE_TYPES.has(element.type)) {
          return element.checked != element.defaultChecked;
        }
        if (element.type == "range" && !element.form) {
          // A volume or seek slider, not something to be submitted.
          return false;
        }
        if (
          element.type == "search" ||
          element.autofillState == "autofill" ||
          element.closest("search, [role=search]")
        ) {
          return false;
        }
      // Falls through.
      case "textarea":
        // Frameworks keep defaultValue in step with value, so what was typed
        // can't be told from the default by comparing the two.
        return !!element.value || !!element.defaultValue;
    }
    return !!element.textContent.trim() || !!element.querySelector("img");
  }
}
