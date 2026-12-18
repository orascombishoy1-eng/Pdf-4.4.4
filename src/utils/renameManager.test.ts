import test from 'node:test';
import assert from 'node:assert/strict';
import { CropRegion } from '../types/crop';
import {
  applyRenameMappingsSafely,
  ImageSlotItem,
  moveImageSlotsByDirection,
  moveImageSlotsToTarget,
  moveTextareaLines,
  validateRenameMapping,
} from './renameManager';

function makeCrop(id: string, name: string, format: CropRegion['format'] = 'png'): CropRegion {
  return {
    id,
    pageNumber: 1,
    indexOnPage: 1,
    name,
    shape: 'rect',
    rect: { x: 10, y: 10, width: 100, height: 100 },
    dpi: 300,
    format,
    jpegQuality: 0.92,
    transparentBackground: false,
    outputWidthPx: 417,
    outputHeightPx: 417,
    estimatedBytes: 10000,
    status: 'ready',
    createdAt: 1,
    updatedAt: 1,
  };
}

test('moveTextareaLines moves single and multi-line selections while keeping caret offset', () => {
  const text = 'photo1\nphoto2\nphoto3';
  // Caret on "photo3" at offset +3 ("pho|to3") -> index 14 + 3 = 17
  const up1 = moveTextareaLines(text, 17, 17, 'up');
  assert.equal(up1.moved, true);
  assert.equal(up1.text, 'photo1\nphoto3\nphoto2');
  assert.equal(up1.selectionStart, 10); // "photo1\n" (7) + 3
  assert.equal(up1.selectionEnd, 10);

  // Move multi-line block (lines 0 & 1: "photo1\nphoto3") down
  const downBlock = moveTextareaLines(up1.text, 2, 10, 'down');
  assert.equal(downBlock.moved, true);
  assert.equal(downBlock.text, 'photo2\nphoto1\nphoto3');
});

test('independent image slot reordering moves only images and keeps empty slots intact', () => {
  const c1 = makeCrop('id1', 'image001');
  const c2 = makeCrop('id2', 'image002');
  const c3 = makeCrop('id3', 'image003');
  const slots: (ImageSlotItem | null)[] = [
    { imageId: 'id1', originalIndex: 0, crop: c1 },
    null,
    { imageId: 'id3', originalIndex: 2, crop: c3 },
  ];

  // Move id3 up into the empty slot
  const movedUp = moveImageSlotsByDirection(slots, [2], 'up');
  assert.equal(movedUp.moved, true);
  assert.equal(movedUp.slots[1]?.imageId, 'id3');
  assert.equal(movedUp.slots[2], null);

  // Drag & drop id3 to top
  const dropped = moveImageSlotsToTarget(
    [
      { imageId: 'id1', originalIndex: 0, crop: c1 },
      { imageId: 'id2', originalIndex: 1, crop: c2 },
      { imageId: 'id3', originalIndex: 2, crop: c3 },
    ],
    [2],
    0
  );
  assert.deepEqual(
    dropped.slots.map((s) => s?.imageId),
    ['id3', 'id1', 'id2']
  );
});

test('validateRenameMapping detects duplicates, invalid chars, count mismatch, and preserves extensions', () => {
  const c1 = makeCrop('id1', 'image001', 'png');
  const c2 = makeCrop('id2', 'image002', 'png');
  const slots: (ImageSlotItem | null)[] = [
    { imageId: 'id1', originalIndex: 0, crop: c1 },
    { imageId: 'id2', originalIndex: 1, crop: c2 },
  ];

  const dupCheck = validateRenameMapping(['photo1', 'photo1.png'], slots);
  assert.equal(dupCheck.isValid, false);
  assert.ok(dupCheck.issues.some((i) => i.type === 'duplicate_name'));

  const invalidCheck = validateRenameMapping(['bad:name', 'good_name'], slots);
  assert.equal(invalidCheck.isValid, false);
  assert.ok(invalidCheck.issues.some((i) => i.type === 'invalid_chars'));

  const mismatchCheck = validateRenameMapping(['one_name', 'two_name', 'extra_name'], slots);
  assert.equal(mismatchCheck.isValid, false);
  assert.equal(mismatchCheck.canProceedWithExtraConfirmation, true);
  assert.deepEqual(mismatchCheck.extraUnmatchedNames, [{ rowIndex: 2, text: 'extra_name' }]);
  assert.ok(mismatchCheck.issues.some((i) => i.type === 'count_mismatch'));

  const valid = validateRenameMapping(['photoA', 'photoB.png'], slots);
  assert.equal(valid.isValid, true);
  assert.equal(valid.mappings[0].newFileName, 'photoA.png');
  assert.equal(valid.mappings[1].newFileName, 'photoB.png');
  assert.equal(valid.mappings[1].normalizedBaseName, 'photoB');
});

test('applyRenameMappingsSafely handles cyclic name swaps cleanly and creates backup snapshot', () => {
  const c1 = makeCrop('id1', 'alpha', 'png');
  const c2 = makeCrop('id2', 'beta', 'jpeg');
  const slots: (ImageSlotItem | null)[] = [
    { imageId: 'id1', originalIndex: 0, crop: c1 },
    { imageId: 'id2', originalIndex: 1, crop: c2 },
  ];
  const validation = validateRenameMapping(['beta', 'alpha'], slots);
  assert.equal(validation.isValid, true);

  const { updatedCrops, backupSnapshot } = applyRenameMappingsSafely([c1, c2], validation.mappings);
  assert.equal(backupSnapshot[0].name, 'alpha');
  assert.equal(backupSnapshot[1].name, 'beta');
  assert.equal(updatedCrops[0].name, 'beta');
  assert.equal(updatedCrops[1].name, 'alpha');
  assert.equal(updatedCrops[1].format, 'jpeg');
});
