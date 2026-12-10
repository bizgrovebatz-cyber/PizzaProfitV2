// What each role may do. The owner can do everything.
// Keep every access check in the app going through can() and storesFor(),
// so changing a role's limits means changing only this file.

export const ROLES = {
  owner: 'Owner',
  dm: 'District Manager',
  gm: 'General Manager',
};

const CAPABILITIES = {
  owner: new Set([
    'users.manage',
    'stores.manage',
    'stores.viewAll',
    'data.upload',
    'goals.manage',
    'events.approve',
    'audits.run',
    'audits.manageForm',
    'certs.manage',
    'notes.gm',
    'metrics.viewOtherStores',
  ]),
  dm: new Set(['audits.run', 'metrics.viewOtherStores', 'certs.manage', 'notes.gm']),
  // A GM sees their own store in full and only its rank among the others.
  // GMs can score their own store (a self OA) and mark action items fixed.
  gm: new Set(['audits.self']),
};

export function can(user, capability) {
  if (!user) return false;
  return CAPABILITIES[user.role]?.has(capability) ?? false;
}

// Stores this user may see. The owner sees every active store;
// everyone else sees only the stores assigned to them.
export function storesFor(db, user) {
  if (can(user, 'stores.viewAll')) {
    return db.prepare('SELECT * FROM stores WHERE active = 1 ORDER BY number').all();
  }
  return db
    .prepare(
      `SELECT s.* FROM stores s JOIN user_stores us ON us.store_id = s.id
       WHERE us.user_id = ? AND s.active = 1 ORDER BY s.number`,
    )
    .all(user.id);
}

export function canSeeStore(db, user, storeId) {
  return storesFor(db, user).some((s) => s.id === Number(storeId));
}
