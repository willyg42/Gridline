// How many cells a pivot reads. Apart from the pivot's other rules, so that
// Query history can use it without loading the page's state.

export const maximumLeafCells = 500;
// The cell limit a person may choose: how many leaf cells Snowflake returns
// (totals are always exact). Only a non-default choice is stored.
export const leafLimitChoices = [500, 1000, 2000, 5000, 10_000, 25_000, 100_000];
// Past 25,000 cells the values in each count too, so what is read and drawn
// stays bounded: 100,000 cells of one or two values, as the server allows
// (PivotLeafLimit in internal/model/aggregates.go).
const cellsAnyValues = 25_000;
const valuesRead = 200_000;
export const largestLeafLimit = (pivot) => leafLimitChoices.findLast((limit) => limit <= cellsAnyValues || limit * Math.max(1, pivot?.measures?.length || 0) <= valuesRead);
export const leafCap = (pivot) => (leafLimitChoices.includes(pivot?.leafLimit) ? Math.min(pivot.leafLimit, largestLeafLimit(pivot)) : maximumLeafCells);
