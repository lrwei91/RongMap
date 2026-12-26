import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
const require=createRequire(import.meta.url);
const { withDatabase }=require('./db');
const { loginWithUsername }=require('./server-session');
const handler=require('./api-v2/recommendations');
function res(){return {headers:{},setHeader(k,v){this.headers[k]=v},status(x){this.code=x;return this},json(x){this.body=x;return this}}}

const AUTO_CLUE = '仅按分享标题初筛，店名和地址待核实。';
function buildSyncSql(batchJson, { preserveExistingLocations = false } = {}) {
 const escapedData = `'${batchJson.replace(/'/g, "''")}'`;
 const escapedClue = `'${AUTO_CLUE.replace(/'/g, "''")}'`;
 const addrExpr = preserveExistingLocations ? 'COALESCE(EXCLUDED.address,friend_recommendations.address)' : 'EXCLUDED.address';
 const latExpr = preserveExistingLocations ? 'COALESCE(EXCLUDED.latitude,friend_recommendations.latitude)' : 'EXCLUDED.latitude';
 const lonExpr = preserveExistingLocations ? 'COALESCE(EXCLUDED.longitude,friend_recommendations.longitude)' : 'EXCLUDED.longitude';
 return `
  BEGIN;
  WITH src AS (
   SELECT m.space_id,m.user_id,j.* FROM space_members m CROSS JOIN jsonb_to_recordset(${escapedData}::jsonb)
   AS j(video_id text,title text,shop_name text,status text,clue text,shared_on date,address text,latitude double precision,longitude double precision) WHERE m.role='admin'
  )
  INSERT INTO friend_recommendations (space_id,owner_id,video_id,title,shop_name,status,clue,shared_on,address,latitude,longitude)
  SELECT space_id,user_id,video_id,title,shop_name,status,clue,shared_on,address,latitude,longitude FROM src
  ON CONFLICT (space_id,owner_id,video_id) DO UPDATE SET
   title=EXCLUDED.title,shop_name=EXCLUDED.shop_name,status=EXCLUDED.status,clue=EXCLUDED.clue,
   shared_on=EXCLUDED.shared_on,address=${addrExpr},latitude=${latExpr},longitude=${lonExpr},changed_at=now()
  WHERE friend_recommendations.deleted_at IS NULL
  AND EXCLUDED.clue <> ${escapedClue}
  AND (friend_recommendations.title,friend_recommendations.shop_name,friend_recommendations.status,
   friend_recommendations.clue,friend_recommendations.shared_on,
   friend_recommendations.address,friend_recommendations.latitude,friend_recommendations.longitude)
  IS DISTINCT FROM (EXCLUDED.title,EXCLUDED.shop_name,EXCLUDED.status,EXCLUDED.clue,EXCLUDED.shared_on,
   ${addrExpr},${latExpr},${lonExpr});
  COMMIT;
 `;
}
it('isolates private recommendation IDs and refuses anonymous, non-admin, and cross-space access', async()=>{
 const db=new PGlite();
 try{
  await db.exec(await readFile(new URL('../db/schema.sql',import.meta.url),'utf8'));
  await db.exec(`INSERT INTO spaces(id,name) VALUES ('s','main'),('b','other');
    INSERT INTO profiles(id,username,name) VALUES ('a','alice','A'),('m','member','M'),('b','bob','B');
    INSERT INTO space_members(space_id,user_id,role) VALUES ('s','a','admin'),('s','m','member'),('b','b','admin');`);
  await db.exec("INSERT INTO recommendation_feeds VALUES ('s','a'),('b','b');");
  await db.exec(`INSERT INTO friend_recommendations(space_id,owner_id,video_id,title,shop_name,status,clue,shared_on)
    VALUES ('s','a','123456','example','shop','pending','test','2026-12-13'),
           ('b','b','123457','other','other','verified','quiet','2026-12-14');`);
  await withDatabase(db,async()=>{
   for(const [user,expected] of [[null,401],['member',403],['alice',200],['bob',200]]){
    const response=res();const token=user?(await loginWithUsername(user)).access_token:'';
    await handler({method:'GET',headers:{authorization:'Bearer '+token}},response);
    expect(response.code).toBe(expected); expect(response.headers['Cache-Control']).toBe('private, no-store');
    if(expected===200)expect(response.body.items.map(i=>i.id)).toEqual([user==='alice'?'123456':'123457']);
   }
   const response=res(); await handler({method:'POST',headers:{}},response);expect(response.code).toBe(405);
   expect(response.headers.Allow).toBe('GET, DELETE');
  });
  expect((await db.query('SELECT count(*)::int AS n FROM locations')).rows[0].n).toBe(0);
 } finally { await db.close(); }
},20000);

it('soft-deletes recommendations and prevents scheduled sync from resurrecting or overwriting them', async()=>{
 const db=new PGlite();
 try{
  await db.exec(await readFile(new URL('../db/schema.sql',import.meta.url),'utf8'));
  await db.exec(`INSERT INTO spaces(id,name) VALUES ('s','main'),('b','other');
    INSERT INTO profiles(id,username,name) VALUES ('a','alice','A'),('m','member','M'),('b','bob','B');
    INSERT INTO space_members(space_id,user_id,role) VALUES ('s','a','admin'),('s','m','member'),('b','b','member');`);
  await db.exec("INSERT INTO recommendation_feeds VALUES ('s','a');");
  await db.exec(`INSERT INTO friend_recommendations(space_id,owner_id,video_id,title,shop_name,status,clue,shared_on)
    VALUES ('s','a','123456','old title','old shop','pending','old clue','2026-12-13'),
           ('s','a','223456','keep title','keep shop','verified','keep clue','2026-12-14');`);
  await withDatabase(db,async()=>{
   const aliceToken=(await loginWithUsername('alice')).access_token;
   const memberToken=(await loginWithUsername('member')).access_token;

   // Anonymous / non-admin / invalid id / unknown id
   const anon=res(); await handler({method:'DELETE',headers:{},query:{id:'123456'}},anon); expect(anon.code).toBe(401);
   const nonAdmin=res(); await handler({method:'DELETE',headers:{authorization:'Bearer '+memberToken},query:{id:'123456'}},nonAdmin); expect(nonAdmin.code).toBe(403);
   const badId=res(); await handler({method:'DELETE',headers:{authorization:'Bearer '+aliceToken},query:{id:'abc'}},badId); expect(badId.code).toBe(400);
   const missing=res(); await handler({method:'DELETE',headers:{authorization:'Bearer '+aliceToken},query:{id:'999999'}},missing); expect(missing.code).toBe(404);

   // Soft-delete 123456 + idempotent repeat
   const del1=res(); await handler({method:'DELETE',headers:{authorization:'Bearer '+aliceToken},query:{id:'123456'}},del1);
   expect(del1.code).toBe(200); expect(del1.body.ok).toBe(true); expect(del1.body.id).toBe('123456'); expect(del1.body.deletedAt).toBeTruthy();
   const del2=res(); await handler({method:'DELETE',headers:{authorization:'Bearer '+aliceToken},query:{id:'123456'}},del2);
   expect(del2.code).toBe(200); expect(del2.body.deletedAt).toEqual(del1.body.deletedAt);

   // GET excludes deleted item
   const list1=res(); await handler({method:'GET',headers:{authorization:'Bearer '+aliceToken}},list1);
   expect(list1.code).toBe(200); expect(list1.body.items.map(i=>i.id)).toEqual(['223456']);

   // Simulate scheduled sync upsert with deleted item (modified), kept item (updated with address/coords), and brand new item
   const batch=JSON.stringify([
    {video_id:'123456',title:'resurrect attempt',shop_name:'new shop',status:'verified',clue:'updated manual clue',shared_on:'2026-12-20',address:'福州市鼓楼区示例路 2 号',latitude:26.08,longitude:119.30},
    {video_id:'223456',title:'keep title updated',shop_name:'keep shop',status:'verified',clue:'keep clue updated',shared_on:'2026-12-14',address:'福州市鼓楼区示例路 1 号',latitude:26.071392,longitude:119.330316},
    {video_id:'323456',title:'fresh video',shop_name:'fresh shop',status:'pending',clue:AUTO_CLUE,shared_on:'2026-12-26',address:null,latitude:null,longitude:null}
   ]);
   await db.exec(buildSyncSql(batch));

   // Deleted 123456 remains tombstoned & untouched; 223456 updated with address/coords; 323456 added; total rows >= batch length (3)
   const list2=res(); await handler({method:'GET',headers:{authorization:'Bearer '+aliceToken}},list2);
   expect(list2.code).toBe(200);
   expect(list2.body.items.map(i=>i.id)).toEqual(['323456','223456']);
   const kept=list2.body.items.find(i=>i.id==='223456');
   expect(kept?.title).toBe('keep title updated');
   expect(kept?.address).toBe('福州市鼓楼区示例路 1 号');
   expect(kept?.latitude).toBeCloseTo(26.071392, 6);
   expect(kept?.longitude).toBeCloseTo(119.330316, 6);

   // Degraded locations sync (null coords with preserveExistingLocations=true) must NOT wipe existing cloud address/coords
   const degradedBatch=JSON.stringify([
    {video_id:'223456',title:'keep title degraded',shop_name:'keep shop',status:'verified',clue:'keep clue updated',shared_on:'2026-12-14',address:null,latitude:null,longitude:null}
   ]);
   await db.exec(buildSyncSql(degradedBatch, { preserveExistingLocations: true }));
   const list3=res(); await handler({method:'GET',headers:{authorization:'Bearer '+aliceToken}},list3);
   const keptAfterDegraded=list3.body.items.find(i=>i.id==='223456');
   expect(keptAfterDegraded?.title).toBe('keep title degraded');
   expect(keptAfterDegraded?.address).toBe('福州市鼓楼区示例路 1 号');
   expect(keptAfterDegraded?.latitude).toBeCloseTo(26.071392, 6);

   const raw=(await db.query("SELECT video_id,title,deleted_at,address FROM friend_recommendations WHERE space_id='s' AND owner_id='a' ORDER BY video_id")).rows;
   expect(raw.length).toBe(3);
   const tombstone=raw.find(r=>r.video_id==='123456');
   expect(tombstone.deleted_at).toBeTruthy();
   expect(tombstone.title).toBe('old title');
   expect(tombstone.address).toBeNull();
  });
 } finally { await db.close(); }
},20000);
