import "./database-fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {POST as action} from "../src/app/api/solo/action/route.ts";
import {POST as legacy} from "../src/app/api/solo/route.ts";
import {guestPlayer} from "../src/lib/profile-server.ts";
import {transaction} from "../src/lib/postgres.ts";

test("new solo state is owned by the server and legacy checkpoints cannot modify it",async()=>{
  const id=randomUUID();
  const credentials=await transaction(async c=>{
    const guest=await guestPlayer(new Request("http://localhost"),c);
    await c.query("INSERT INTO solo_lobbies(player_id,code,match_id,phase) VALUES ($1,'ABCDEF',$2,'preparing')",[guest.id,id]);
    return guest.cookie.split(";")[0];
  });
  const post=(handler,body,cookie=credentials)=>handler(new Request("http://localhost/api/solo",{method:"POST",headers:{cookie},body:JSON.stringify({id,...body})}));
  const open={action:"open",character:"mira",name:"Mira"};
  assert.equal((await post(action,open,"")).status,401);
  const start=await post(action,open);
  assert.equal(start.status,200);
  const {view}=await start.json();
  assert.equal(view.game.phase,"preparing");
  assert.equal((await post(action,{action:"sync",game:{...view.game,phase:"finished"}})).status,400);
  assert.equal((await post(legacy,{action:"start",name:"Mira",character:"mira"})).status,404);
  assert.equal((await post(legacy,{action:"update",phase:"finished",delivered:3})).status,404);
  const command={action:"storm",actionId:randomUUID()};
  assert.equal((await post(action,command)).status,200);
  assert.equal((await post(action,command)).status,200);
  const events=await transaction(c=>c.query("SELECT event_type,details,player_name FROM game_timeline WHERE match_id=$1 AND event_id IS NOT NULL ORDER BY event_id",[id]));
  assert.deepEqual(events.rows.map(row=>row.event_type),["command","storm","storm_started","world_changed"]);
  assert.equal(events.rows[2].details.source,"player");
  assert.equal(events.rows[2].player_name,"Mira");
  const retry=await transaction(c=>c.query("INSERT INTO coop_actions(member_id,action_id) SELECT id,$2 FROM game_members WHERE match_id=$1 ON CONFLICT DO NOTHING",[id,command.actionId]));
  assert.equal(retry.rowCount,0);
  assert.equal((await post(action,{action:"end"})).status,200);
  assert.equal((await post(action,{action:"end"})).status,200);
});
