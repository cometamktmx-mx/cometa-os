/**
 * Non-authoritative projection of a V2 response. This function never sends a
 * request, asserts a successful purchase, maps a package to an internal key,
 * dereferences provider URLs, or returns address, label, tracking or raw data.
 * Persist references only in an access-controlled attempt record and use an
 * authenticated provider lookup before deciding whether a guide exists.
 */
export type ShipmentObservation = {
  shipmentId: string | null;
  rateId: string | null;
  providerStatus: string | null;
  creationType: 'single' | 'multipackage' | 'multishipment' | null;
  packageCount: number | null;
  packageNumbers: Array<string | null> | null;
  labelFieldPresent: boolean;
  masterTrackingFieldPresent: boolean;
};
export type ShipmentReceipt = {
  state: 'REQUIRES_RECONCILIATION';
  httpAccepted: boolean;
  partial: boolean;
  observations: ShipmentObservation[];
};

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const opaque = (value: unknown): string | null => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value) ? value : null;
const status = (value: unknown): string | null => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) ? value : null;
const present = (value: unknown): boolean => typeof value === 'string' && value.length > 0 && value.length <= 4096;
const type = (value: unknown): ShipmentObservation['creationType'] =>
  value === 'single' || value === 'multipackage' || value === 'multishipment' ? value : null;

export function observeSkydropxShipmentReceipt(value: unknown, httpStatus: number): ShipmentReceipt {
  const result: ShipmentReceipt = {state:'REQUIRES_RECONCILIATION',httpAccepted:[200,201,202].includes(httpStatus),partial:true,observations:[]};
  const data = record(value)?.data;
  if (!Array.isArray(data) || data.length === 0 || data.length > 100) return result;
  let complete = true;
  for (const raw of data) {
    const row = record(raw), rate = record(row?.rate);
    if (!row) { complete = false; continue; }
    let packageCount: number | null = null, packageNumbers: Array<string | null> | null = null;
    if (Array.isArray(row.packages) && row.packages.length > 0 && row.packages.length <= 100) {
      packageCount = row.packages.length;
      packageNumbers = row.packages.map(item => opaque(record(item)?.package_number));
      if (packageNumbers.some(number => number === null) || new Set(packageNumbers).size !== packageNumbers.length) complete = false;
    } else complete = false;
    const observation: ShipmentObservation = {
      shipmentId:opaque(row.id),rateId:opaque(rate?.id),providerStatus:status(row.status),
      creationType:type(rate?.shipment_creation_type),packageCount,packageNumbers,
      labelFieldPresent:present(row.label_url),masterTrackingFieldPresent:present(row.master_tracking_number),
    };
    if (!observation.shipmentId || !observation.rateId || !observation.providerStatus || !observation.creationType) complete = false;
    result.observations.push(observation);
  }
  const ids = result.observations.map(x => x.shipmentId).filter((x): x is string => x !== null);
  if (new Set(ids).size !== ids.length) complete = false;
  // Even a structurally complete 202 may be pending, a multishipment may be
  // incomplete, and a returned label field is not proof of its accessibility.
  result.partial = !complete;
  return result;
}
