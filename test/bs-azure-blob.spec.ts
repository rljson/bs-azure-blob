// @license
// Copyright (c) rljson
//
// Use of this source code is governed by terms that can be
// found in the LICENSE file in the root of this package.

import { describe, expect, it } from 'vitest';

import { BsAzureBlob } from '../src/bs-azure-blob.ts';

describe('BsAzureBlob', () => {
  it('greets with the greeting', () => {
    expect(new BsAzureBlob('Hi').greet('Ada')).toBe('Hi, Ada!');
  });

  it('example() greets with Hello', () => {
    expect(BsAzureBlob.example().greet('Ada')).toBe('Hello, Ada!');
    expect(BsAzureBlob.example({ greeting: 'Hey' }).greeting).toBe('Hey');
  });
});
