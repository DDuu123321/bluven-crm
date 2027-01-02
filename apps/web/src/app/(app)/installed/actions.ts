'use server';

// The register of what is installed: its serial numbers, its warranties, and what was replaced.
import { addDevice, putBackDevice, removeDevice, removeEquipmentFile, replaceDevice, saveDevice, saveSerials, setRequestDevice, takeOutDevice, undoReplacement } from '@bluven/core';
import { INVALID_REQUEST, runAction, validArgs } from '@/lib/action';
import type { ActionResult } from '@/lib/action-types';
import { bool, dateOnly, int, str } from '@/lib/form';

/** The fields that say what is on record of one: its serial numbers, its days and its warranty. */
const deviceFields = (formData: FormData) => ({
  serials: str(formData, 'serials'),
  installedOn: dateOnly(formData, 'installedOn'),
  warrantyFrom: dateOnly(formData, 'warrantyFrom'),
  warrantyYears: int(formData, 'warrantyYears'),
  outputWarrantyYears: int(formData, 'outputWarrantyYears'),
  note: str(formData, 'note'),
});

export async function saveDeviceAction(deviceId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(deviceId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await saveDevice(ctx, { deviceId, ...deviceFields(formData) });
    return { message: 'Saved.' };
  });
}

/** The serial numbers of a whole job at once: a field "serials-<device>" for each model. */
export async function saveSerialsAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    const lists = Object.fromEntries([...new Set(formData.keys())].filter((k) => k.startsWith('serials-')).map((k) => [k.slice('serials-'.length), str(formData, k)]));
    const { missing } = await saveSerials(ctx, { orderId, lists });
    return { message: missing > 0 ? `Saved. ${missing} serial number${missing === 1 ? ' is' : 's are'} still missing.` : 'Saved. Every serial number is on record.' };
  });
}

export async function addDeviceAction(orderId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(orderId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await addDevice(ctx, { orderId, equipmentId: str(formData, 'equipmentId'), name: str(formData, 'name'), category: str(formData, 'category'), quantity: int(formData, 'quantity') ?? 1, ...deviceFields(formData) });
    return { message: 'Added to what is installed.' };
  });
}

/** One was replaced: the old one stays on record with its serial numbers. */
export async function replaceDeviceAction(deviceId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(deviceId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await replaceDevice(ctx, {
      deviceId,
      equipmentId: str(formData, 'equipmentId'),
      name: str(formData, 'name'),
      quantity: int(formData, 'quantity') ?? undefined,
      oldSerials: str(formData, 'oldSerials'),
      serials: str(formData, 'serials'),
      on: dateOnly(formData, 'on'),
      warrantyAnew: bool(formData, 'warrantyAnew'),
      note: str(formData, 'note'),
    });
    return { message: 'The replacement is on record. The old one stays there, with its serial number.' };
  });
}

export async function undoReplacementAction(deviceId: string): Promise<ActionResult> {
  if (!validArgs(deviceId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await undoReplacement(ctx, { deviceId });
    return { message: 'The replacement is taken back.' };
  });
}

export async function takeOutDeviceAction(deviceId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(deviceId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await takeOutDevice(ctx, { deviceId, on: dateOnly(formData, 'on'), note: str(formData, 'note') });
    return { message: 'It is on record as taken out.' };
  });
}

export async function putBackDeviceAction(deviceId: string): Promise<ActionResult> {
  if (!validArgs(deviceId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await putBackDevice(ctx, { deviceId });
    return { message: 'It is in use again.' };
  });
}

export async function removeDeviceAction(deviceId: string): Promise<ActionResult> {
  if (!validArgs(deviceId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await removeDevice(ctx, { deviceId });
    return { message: 'Taken off the register.' };
  });
}

/** Which piece of the customer's equipment a request is about. */
export async function requestDeviceAction(requestId: string, formData: FormData): Promise<ActionResult> {
  if (!validArgs(requestId, formData)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await setRequestDevice(ctx, { requestId, deviceId: str(formData, 'deviceId') || null });
  });
}

/** A paper of the maker's is taken off the catalogue. */
export async function removeEquipmentFileAction(fileId: string): Promise<ActionResult> {
  if (!validArgs(fileId)) return INVALID_REQUEST;
  return runAction(async (ctx) => {
    await removeEquipmentFile(ctx, { fileId });
  });
}
