import assert from "node:assert/strict";
import {test} from "node:test";
import {previewUsage} from "./preview.ts";
test("one collection per preview burst, separate settings owners", async () => {
  let calls = 0;
  const host = {providers:{listUsage:async()=>{calls++;return {providers:[{providerId:"codex",status:"available"}]}}}} as never;
  const policy = {};
  await Promise.all([previewUsage(policy,host,false),previewUsage(policy,host,false)]);
  assert.equal((await previewUsage(policy,host,false))[0].providerId,"codex");
  assert.equal(calls,1);
  await previewUsage({},host,false);
  assert.equal(calls,2);
});
