// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

export class ZenTabUnloadParent extends JSWindowActorParent {
  /**
   * @returns {Promise<boolean>} Whether the document holds input from the user
   *   that unloading it would lose.
   */
  hasUnsavedInput() {
    return this.sendQuery("ZenTabUnload:HasUnsavedInput");
  }
}
