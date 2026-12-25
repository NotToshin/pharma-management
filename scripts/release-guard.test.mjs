import test from "node:test";
import assert from "node:assert/strict";
import { guard } from "./release-guard.mjs";
const base = {candidate:"new", previous:"old", current:async()=>"new", pause:async()=>{}};
test("transient failure recovers without rollback", async()=>{
  let n=0;
  assert.equal(await guard({...base,probe:async()=>++n===2}),"healthy");
});
test("three failures roll back and recheck", async()=>{
  let active="new", attempts=0;
  assert.equal(await guard({...base,current:async()=>active,probe:async()=>++attempts>3,
    rollback:async id=>{assert.equal(attempts,3);active=id}}),"rolled back");
  assert.equal(active,"old");
});
test("never roll back an intervening deployment", async()=>{
  let n=0;
  await assert.rejects(guard({...base,current:async()=>++n===4?"other":"new",probe:async()=>false}),/alias changed/);
});
