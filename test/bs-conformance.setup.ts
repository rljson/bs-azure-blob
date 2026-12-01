// @license
// Copyright (c) 2026 Rljson
//
// Use of this source code is governed by terms that can be
// found in the LICENSE file in the root of this package.

import { BsTestSetup } from "@rljson/bs";

import { azuriteConnectionString, BsAzureBlob } from "../src/bs-azure-blob.ts";

// .............................................................................
/**
 * Runs the conformance tests of `@rljson/bs` against a container of the
 * emulator Azurite.
 */
class MyBsTestSetup implements BsTestSetup {
  bs: BsAzureBlob;

  constructor() {
    this.bs = BsAzureBlob.fromConnectionString(
      azuriteConnectionString,
      "bs-conformance",
    );
  }

  async beforeAll(): Promise<void> {
    await this.bs.createContainer();
  }

  async beforeEach(): Promise<void> {
    await this.bs.clear();
  }

  async afterEach(): Promise<void> {
    // Nothing to do
  }

  async afterAll(): Promise<void> {
    await this.bs.container.deleteIfExists();
  }
}

// .............................................................................
export const testSetup = () => new MyBsTestSetup();
