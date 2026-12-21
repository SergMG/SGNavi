export interface FuelType {
  id: string;
  name: string;
  osmTag: string;
}

export const FUEL_TYPES: FuelType[] = [
  { id: 'octane_92', name: 'АИ-92', osmTag: 'fuel:octane_92' },
  { id: 'octane_95', name: 'АИ-95', osmTag: 'fuel:octane_95' },
  { id: 'octane_98', name: 'АИ-98', osmTag: 'fuel:octane_98' },
  { id: 'octane_100', name: 'АИ-100', osmTag: 'fuel:octane_100' },
  { id: 'diesel', name: 'Дизель', osmTag: 'fuel:diesel' },
  { id: 'lpg', name: 'Газ (СУГ)', osmTag: 'fuel:lpg' },
  { id: 'cng', name: 'Метан (КПГ)', osmTag: 'fuel:cng' },
  { id: 'electricity', name: 'Электро', osmTag: 'fuel:electricity' },
];

export function fuelTypeById(id: string): FuelType | undefined {
  return FUEL_TYPES.find((f) => f.id === id);
}

export function fuelTypeIdsFromOsmTags(tags: Record<string, string>): string[] {
  const result: string[] = [];
  for (const ft of FUEL_TYPES) {
    const v = tags[ft.osmTag];
    if (v === 'yes' || v === 'true' || v === '1') result.push(ft.id);
  }
  return result;
}
