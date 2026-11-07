const crypto = require('node:crypto');
const { transaction, one, dbError } = require('./db');
const { addActivity } = require('./shared-store');

async function registerMember(identity, username, name) {
  return transaction(async (db) => {
    const newProfile = await one(db, `INSERT INTO profiles (id,username,name) VALUES ($1,$2,$3)
      ON CONFLICT (username) DO NOTHING RETURNING id,name`, [crypto.randomUUID(), username, name]);
    if (!newProfile) {
      const member = await one(db, `SELECT p.id,p.name,p.username,m.role,m.created_at AS "createdAt"
        FROM profiles p JOIN space_members m ON m.user_id=p.id WHERE p.username=$1 AND m.space_id=$2`, [username, identity.spaceId]);
      if (!member) throw dbError('该用户名已被使用', 409);
      return { member, created: false };
    }
    const membership = await one(db, `INSERT INTO space_members (space_id,user_id,role,invited_by)
      VALUES ($1,$2,'member',$3) RETURNING role,created_at AS "createdAt"`, [identity.spaceId, newProfile.id, identity.user.id]);
    await addActivity(identity, 'member_added', name, '', db);
    return { member: { ...newProfile, username, ...membership }, created: true };
  });
}

module.exports = { registerMember };
