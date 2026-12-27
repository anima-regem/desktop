// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

/** Input types whose value is a choice rather than typed text. */
const CHECKABLE_TYPES = new Set(["checkbox", "radio"]);

/**
 * A field the user has edited.
 *
 * @typedef {object} EditedField
 * @property {nsIWeakReference} ref The element.
 * @property {boolean} hadContent Whether it had content before the first edit.
 * @property {boolean} holdsInput Whether it held input as of the last edit.
 */

/**
 * Remembers which fields of a document the user has edited, so that the tab
 * isn't unloaded while the page still holds something they would lose.
 */
export class ZenTabUnloadChild extends JSWindowActorChild {
  /** @type {EditedField[]} */
  #edited = [];

  /**
   * Editors that render the text themselves cancel "beforeinput" and never get
   * an "input" event, while checkboxes and selects only get the latter.
   *
   * @param {InputEvent} event
   */
  handleEvent(event) {
    if (!event.isTrusted) {
      return;
    }
    // Fields inside of a shadow tree are retargeted to their host.
    let element = event.composedTarget;
    if (element.nodeType == element.DOCUMENT_NODE) {
      element = element.body;
    }
    if (!element || this.#isDisposable(element)) {
      return;
    }
    let field = this.#edited.find(({ ref }) => ref.get() == element);
    if (!field) {
      field = {
        ref: Cu.getWeakReference(element),
        hadContent: event.type == "beforeinput" && this.#hasContent(element),
      };
      this.#edited = this.#edited.filter(
        ({ ref, holdsInput }) => holdsInput || ref.get()
      );
      this.#edited.push(field);
    }
    field.holdsInput = this.#holdsInput(element, field.hadContent);
  }

  receiveMessage(message) {
    if (message.name == "ZenTabUnload:HasUnsavedInput") {
      // The page may still have the value of a field it removed, like those of
      // the previous steps of a form.
      return this.#edited.some(({ ref, hadContent, holdsInput }) => {
        const element = ref.get();
        return element ? this.#holdsInput(element, hadContent) : holdsInput;
      });
    }
    return undefined;
  }

  /**
   * @param {Element} element
   * @returns {boolean} Whether it's a search box, or a volume or seek slider.
   */
  #isDisposable(element) {
    if (element.localName != "input" || CHECKABLE_TYPES.has(element.type)) {
      return false;
    }
    return (
      element.type == "search" ||
      (element.type == "range" && !element.form) ||
      !!element.closest("search, [role=search]")
    );
  }

  #hasContent(element) {
    if (element.localName == "input" || element.localName == "textarea") {
      return !!element.value;
    }
    return !!element.textContent.trim() || !!element.querySelector("img");
  }

  #holdsInput(element, hadContent) {
    switch (element.localName) {
      case "select":
        return true;
      case "input":
        if (CHECKABLE_TYPES.has(element.type)) {
          return element.checked != element.defaultChecked;
        }
        if (element.autofillState == "autofill") {
          return false;
        }
      // Falls through.
      case "textarea":
        // Frameworks keep defaultValue in step with value, so what was typed
        // can't be told from the default by comparing the two.
        return hadContent || !!element.value || !!element.defaultValue;
    }
    return hadContent || this.#hasContent(element);
  }
}
