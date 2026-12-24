// Temperature conversion and display. Everything is stored in Celsius.

import type { TemperatureUnit } from '../types';

export function fToC(fahrenheit: number): number {
  return ((fahrenheit - 32) * 5) / 9;
}

export function cToF(celsius: number): number {
  return (celsius * 9) / 5 + 32;
}

export function fromCelsius(celsius: number, unit: TemperatureUnit): number {
  return unit === 'F' ? cToF(celsius) : celsius;
}

export function toCelsius(value: number, unit: TemperatureUnit): number {
  return unit === 'F' ? fToC(value) : value;
}

/** "165°F"; "--" when there is no reading */
export function formatTemp(celsius: number | null | undefined, unit: TemperatureUnit): string {
  if (celsius === null || celsius === undefined) return '--';
  return `${Math.round(fromCelsius(celsius, unit))}°${unit}`;
}

/** A difference rather than a reading: 10°C apart is 18°F apart */
export function formatTempDifference(celsius: number, unit: TemperatureUnit): string {
  return `${Math.round(unit === 'F' ? (celsius * 9) / 5 : celsius)}°${unit}`;
}
