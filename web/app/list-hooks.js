// hooks.spillsFor(table, scalar) is where a blank sheet's lists go
// (list-spill.js), for the cells read of it from other sheets; cell-values.js
// sets it. A module of its own, so that neither needs the other to load first.
export const listHooks = { spillsFor: null };
