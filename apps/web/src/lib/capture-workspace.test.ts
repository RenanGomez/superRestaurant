import assert from "node:assert/strict";
import test from "node:test";
import { parseAutosaveCaptureDraftCommandV1, parseBranchScope, type CaptureDraftSummaryV1,
  type CaptureTrayItemV2 } from "@super-restaurant/shared-types";
import { canStartCapture, captureDeviceId, clearPendingCaptureAutosave, isRecoverableCaptureDraft, parseInitialDraftId,
  persistPendingCaptureAutosave, readPendingCaptureAutosave, rehydrateCaptureWorkspace, requestCapture,
  resolveLinkedCaptureDraft, shortCaptureDraftId, shouldRenewLease } from "./capture-workspace.js";
import { getCaptureConfirmationContext } from "./capture-confirmation-context.js";
const scope={restaurantId:"1e37ae13-8507-484c-969f-2176f77b7000",branchId:"23723e10-c0bf-49fd-9363-4f0e2c60e955"};
const confirmationScope=parseBranchScope(scope);
assert.ok(confirmationScope);
const captureDraftId="ee50f0f6-746f-47cb-8383-ad7834ef3ef0";
test("short capture ID distinguishes drafts without exposing a full UUID", () => {
  assert.equal(shortCaptureDraftId(captureDraftId), "EF3EF0");
  assert.equal(shortCaptureDraftId("ee50f0f6-746f-47cb-8383-ad7834abcdef"), "ABCDEF");
});
test("a draft can start only when its fulfillment has what it needs", () => {
  assert.equal(canStartCapture("delivery", false, ""), false, "domicilio without a customer never starts");
  assert.equal(canStartCapture("delivery", true, ""), true);
  assert.equal(canStartCapture("pickup", false, ""), false, "recoger requires a name");
  assert.equal(canStartCapture("pickup", false, "   "), false, "a blank name is not a name");
  assert.equal(canStartCapture("pickup", false, "Ana Torres"), true);
  assert.equal(canStartCapture("counter", false, ""), true, "mostrador starts directly");
  assert.equal(canStartCapture("dine_in", false, ""), true, "mesa starts directly");
  assert.equal(canStartCapture(null, true, "Ana"), false, "no fulfillment cannot start");
});
test("drafts are kept unless the server explicitly reports zero lines", () => {
  const summary: CaptureDraftSummaryV1 = { schemaVersion: 1, scope: confirmationScope, captureDraftId, folio: "C-1", sourceChannel: "phone",
    fulfillmentChannel: "delivery", status: "draft", attentionStatus: "unclaimed",
    ownerMembershipId: null, version: 3, updatedAt: "2026-09-17T12:00:00.000Z" };
  const v2 = (extra: Partial<CaptureTrayItemV2>): CaptureTrayItemV2 => ({ ...summary, schemaVersion: 2,
    attentionLeaseExpiresAt: null, customer: null, totalMinor: null, currency: null, ...extra });
  assert.equal(isRecoverableCaptureDraft(summary), true, "a V1 summary carries no content facts, so it is kept");
  assert.equal(isRecoverableCaptureDraft(v2({})), true, "a null customer and an unpriced selection do not prove emptiness");
  assert.equal(isRecoverableCaptureDraft(v2({ customer: { displayName: "Ana", phone: "5551234567" } })), true);
  assert.equal(isRecoverableCaptureDraft(v2({ totalMinor: 12345, currency: "MXN" })), true);
  assert.equal(isRecoverableCaptureDraft(v2({ totalMinor: 0, currency: "MXN" })), true, "a zero total is still a priced selection");
  assert.equal(isRecoverableCaptureDraft({ ...v2({}), lineCount: 0 } as CaptureTrayItemV2), false,
    "an explicit zero line count hides the row");
  assert.equal(isRecoverableCaptureDraft({ ...v2({ customer: { displayName: "Ana", phone: "555" } }), lineCount: 0 } as CaptureTrayItemV2), true,
    "a draft with a customer remains recoverable even with zero lines");
});
test("lease renewal requires a visible, recently active workspace even after the old expiry", () => {
  const now = Date.parse("2026-10-03T12:00:00.000Z");
  const expiry = "2026-10-03T12:05:00.000Z";
  assert.equal(shouldRenewLease(now, now - 120_000, true, expiry), true);
  assert.equal(shouldRenewLease(now, now - 120_001, true, expiry), true);
  assert.equal(shouldRenewLease(now, now, false, expiry), false);
  assert.equal(shouldRenewLease(now, now, true, "2026-10-03T11:55:00.000Z"), true);
  assert.equal(shouldRenewLease(now, now + 1, true, expiry), false);
});
const mutation={schemaVersion:1,scope,captureDraftId,expectedVersion:0,sourceChannel:"phone",fulfillmentChannel:"delivery",eventId:"b2f98c08-e0cd-4819-a2ac-361662b33575",idempotencyKey:"75178249-d01e-4462-8f75-7fe1b777acaf",deviceId:"df0f904e-df39-4c4e-a619-924bc21e59cb",occurredAt:"2026-09-17T12:00:00.000Z"};
const detail={schemaVersion:1,scope,captureDraftId,folio:"C-1",sourceChannel:"phone",fulfillmentChannel:"delivery",status:"draft",attentionStatus:"claimed",ownerMembershipId:"d6f3073e-4d2d-4b9f-90ea-926e5a86ff02",version:1,updatedAt:"2026-09-17T12:00:00.000Z",attentionLeaseId:"a409ec59-9f5e-496d-a45d-b83a46b49674",attentionLeaseExpiresAt:"2026-09-17T12:05:00.000Z",confirmedOrderId:null,customerSnapshotRef:null,fulfillmentSnapshotRef:null};
test("capture request uses a protected fixed route and validates output",async()=>{let url="";const old=globalThis.fetch;globalThis.fetch=async input=>{url=String(input);return new Response(JSON.stringify({schemaVersion:1,detail,replayed:false}),{status:200});};try{const result=await requestCapture("token","https://api.example.com","create",mutation);assert.equal(url,"https://api.example.com/api/v1/captures");assert.equal(result.ok,true);}finally{globalThis.fetch=old;}});
test("capture request rejects malformed commands before transport",async()=>{const old=globalThis.fetch;let called=false;globalThis.fetch=async()=>{called=true;return new Response();};try{assert.deepEqual(await requestCapture("token","https://api.example.com","create",{}),{ok:false,error:"invalid"});assert.equal(called,false);}finally{globalThis.fetch=old;}});
test("capture request maps bounded failures",async()=>{const old=globalThis.fetch;try{for(const [status,error] of [[400,"invalid"],[403,"denied"],[404,"missing"],[409,"conflict"],[500,"unavailable"]] as const){globalThis.fetch=async()=>new Response("{}",{status});assert.deepEqual(await requestCapture("token","https://api.example.com","create",mutation),{ok:false,error});}}finally{globalThis.fetch=old;}});
test("capture request rejects a response for another mutation",async()=>{const old=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({schemaVersion:1,detail:{...detail,version:2},replayed:false}),{status:200});try{assert.deepEqual(await requestCapture("token","https://api.example.com","create",mutation),{ok:false,error:"unavailable"});}finally{globalThis.fetch=old;}});
test("holding a capture calls the leased endpoint and validates its persisted state", async () => {
  const old = globalThis.fetch;
  const command = { schemaVersion: 1, scope, captureDraftId, expectedVersion: 1,
    attentionLeaseId: detail.attentionLeaseId, eventId: mutation.eventId,
    idempotencyKey: mutation.idempotencyKey, deviceId: mutation.deviceId, occurredAt: mutation.occurredAt };
  let url = "";
  try {
    globalThis.fetch = async (input, init) => {
      url = String(input);
      assert.deepEqual(JSON.parse(String(init?.body)), command);
      return new Response(JSON.stringify({ schemaVersion: 1, replayed: false,
        detail: { ...detail, attentionStatus: "held", attentionLeaseId: null,
          attentionLeaseExpiresAt: null, ownerMembershipId: null, version: 2 } }), { status: 200 });
    };
    assert.equal((await requestCapture("token", "https://api.example.com", "hold", command)).ok, true);
    assert.equal(url, "https://api.example.com/api/v1/captures/hold");
    assert.deepEqual(await requestCapture("token", "https://api.example.com", "hold", { ...command, attentionLeaseId: "bad" }),
      { ok: false, error: "invalid" });
  } finally { globalThis.fetch = old; }
});
test("capture tray uses the protected route and rejects foreign scope",async()=>{const old=globalThis.fetch;let url="";const request={schemaVersion:1,scope,limit:20};try{globalThis.fetch=async input=>{url=String(input);return new Response(JSON.stringify({schemaVersion:1,items:[{schemaVersion:1,scope,captureDraftId,folio:"C-1",sourceChannel:"phone",fulfillmentChannel:"delivery",status:"draft",attentionStatus:"claimed",ownerMembershipId:detail.ownerMembershipId,version:3,updatedAt:detail.updatedAt}]}),{status:200})};const result=await requestCapture("token","https://api.example.com","tray",request);assert.equal(url,"https://api.example.com/api/v1/captures/tray");assert.equal(result.ok,true);globalThis.fetch=async()=>new Response(JSON.stringify({schemaVersion:1,items:[{schemaVersion:1,scope:{...scope,branchId:captureDraftId},captureDraftId,folio:"C-1",sourceChannel:"phone",fulfillmentChannel:"delivery",status:"draft",attentionStatus:"claimed",ownerMembershipId:detail.ownerMembershipId,version:3,updatedAt:detail.updatedAt}]}),{status:200});assert.deepEqual(await requestCapture("token","https://api.example.com","tray",request),{ok:false,error:"unavailable"});}finally{globalThis.fetch=old;}});

test("V2 tray keeps server customer and item price, with V1 response fallback", async () => {
  const old = globalThis.fetch;
  const summary = { schemaVersion: 1, scope, captureDraftId, folio: "C-1", sourceChannel: "phone",
    fulfillmentChannel: "delivery", status: "draft", attentionStatus: "claimed",
    ownerMembershipId: detail.ownerMembershipId, version: 3, updatedAt: detail.updatedAt };
  const request = { schemaVersion: 2, scope, limit: 20 };
  try {
    globalThis.fetch = async (_input, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), request);
      return new Response(JSON.stringify({ schemaVersion: 2, items: [{ ...summary, schemaVersion: 2,
        customer: { displayName: "Ana", phone: "5551234567" }, totalMinor: 12345, currency: "MXN",
        attentionLeaseExpiresAt: detail.attentionLeaseExpiresAt }] }), { status: 200 });
    };
    const enriched = await requestCapture("token", "https://api.example.com", "tray", request);
    assert.equal(enriched.ok && enriched.value.schemaVersion, 2);
    globalThis.fetch = async () => new Response(JSON.stringify({ schemaVersion: 1, items: [summary] }), { status: 200 });
    const legacy = await requestCapture("token", "https://api.example.com", "tray", request);
    assert.equal(legacy.ok && legacy.value.schemaVersion, 1);
  } finally { globalThis.fetch = old; }
});

test("lease renewal validates identity and surfaces a taken lease", async () => {
  const old = globalThis.fetch;
  const command = { schemaVersion: 1, scope, captureDraftId, attentionLeaseId: detail.attentionLeaseId };
  try {
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), "https://api.example.com/api/v1/captures/lease/renew");
      assert.deepEqual(JSON.parse(String(init?.body)), command);
      return new Response(JSON.stringify({ schemaVersion: 1, captureDraftId,
        attentionLeaseId: detail.attentionLeaseId, attentionLeaseExpiresAt: detail.attentionLeaseExpiresAt,
        version: detail.version }), { status: 200 });
    };
    assert.equal((await requestCapture("token", "https://api.example.com", "renew", command)).ok, true);
    globalThis.fetch = async () => new Response(JSON.stringify({ code: "CAPTURE_LEASE_TAKEN" }), { status: 409 });
    assert.deepEqual(await requestCapture("token", "https://api.example.com", "renew", command),
      { ok: false, error: "conflict", code: "CAPTURE_LEASE_TAKEN" });
  } finally { globalThis.fetch = old; }
});

test("capture selection plan uses the protected route and validates version, scope and capture id",async()=>{const old=globalThis.fetch;let url="";const catalogVersion="47f7f293-b155-42b9-bdc7-f9be3846f44e";const productId="ec5e7c30-edac-4b79-bf8c-e363b041c59f";const lineId="60a26e69-3ea6-4ef8-8a2b-ad43ba0a0da1";const planCommand={schemaVersion:1,scope,captureDraftId,expectedVersion:1,attentionLeaseId:detail.attentionLeaseId,eventId:mutation.eventId,idempotencyKey:mutation.idempotencyKey,deviceId:mutation.deviceId,occurredAt:mutation.occurredAt,plan:{schemaVersion:1,catalogVersion,lines:[{lineId,productId,variantId:null,quantity:2,modifierGroups:[],note:null}]}};const workspaceV5={schemaVersion:5,detail:{...detail,schemaVersion:2,version:2,deliveryInstructions:null},customerSnapshot:null,fulfillmentSnapshot:null,repeatOrderPlan:null,selectionPlan:{schemaVersion:1,catalogVersion,appliedCaptureVersion:2,lineCount:1},selectionProjection:{schemaVersion:1,catalogVersion,currency:"MXN",subtotalMinor:9000,itemsTotalMinor:9000,lineCount:1,lines:[{lineId,productId,variantId:null,productName:"Tacos vigentes",quantity:2,unitPriceMinor:4500,lineTotalMinor:9000,note:null,modifiers:[]}]},deliveryQuote:null,paymentBasis:null,paymentIntent:null,paymentProjection:null};try{globalThis.fetch=async input=>{url=String(input);return new Response(JSON.stringify(workspaceV5),{status:200});};const result=await requestCapture("token","https://api.example.com","selectionPlan",planCommand);assert.equal(url,"https://api.example.com/api/v1/captures/selection-plan");assert.equal(result.ok,true);assert.deepEqual(await requestCapture("token","https://api.example.com","selectionPlan",{...planCommand,scope:{...scope,branchId:captureDraftId}}),{ok:false,error:"unavailable"});globalThis.fetch=async()=>new Response(JSON.stringify({...workspaceV5,detail:{...workspaceV5.detail,version:1}}),{status:200});assert.deepEqual(await requestCapture("token","https://api.example.com","selectionPlan",planCommand),{ok:false,error:"unavailable"});globalThis.fetch=async()=>new Response(JSON.stringify({...workspaceV5,detail:{...workspaceV5.detail,version:5}}),{status:200});assert.equal((await requestCapture("token","https://api.example.com","selectionPlan",planCommand)).ok,true);globalThis.fetch=async()=>new Response("{}",{status:409});assert.deepEqual(await requestCapture("token","https://api.example.com","selectionPlan",planCommand),{ok:false,error:"conflict"});const legacyV4={schemaVersion:4,detail:workspaceV5.detail,customerSnapshot:null,fulfillmentSnapshot:null,repeatOrderPlan:null,selectionPlan:workspaceV5.selectionPlan,selectionProjection:workspaceV5.selectionProjection};const rehydratedLegacy=rehydrateCaptureWorkspace(legacyV4);assert.equal(rehydratedLegacy?.selectionPlan?.lineCount,1);assert.equal(rehydratedLegacy?.paymentIntent,null);assert.equal(rehydratedLegacy?.paymentProjection,null);assert.equal(rehydratedLegacy?.deliveryQuote,null);const rehydratedV5=rehydrateCaptureWorkspace(workspaceV5);assert.equal(rehydratedV5?.selectionPlan?.lineCount,1);assert.equal(rehydratedV5?.paymentIntent,null);}finally{globalThis.fetch=old;}});

test("capture assignment directory and mutations use fixed scoped routes",async()=>{const old=globalThis.fetch;const urls:string[]=[];const targetMembershipId="8cc7eb84-af2a-4e84-95de-967c39af86ab";const common={schemaVersion:1,scope,captureDraftId,expectedVersion:1,eventId:mutation.eventId,idempotencyKey:mutation.idempotencyKey,deviceId:mutation.deviceId,occurredAt:mutation.occurredAt};try{globalThis.fetch=async input=>{const url=String(input);urls.push(url);if(url.endsWith("/assignment-candidates"))return new Response(JSON.stringify({schemaVersion:1,scope,candidates:[{schemaVersion:1,membershipId:targetMembershipId,displayLabel:"caja@example.com",roles:["cashier"]}]}),{status:200});return new Response(JSON.stringify({schemaVersion:1,replayed:false,detail:{...detail,version:2,ownerMembershipId:url.endsWith("/transfer")?targetMembershipId:detail.ownerMembershipId}}),{status:200});};assert.equal((await requestCapture("token","https://api.example.com","assignmentCandidates",{schemaVersion:1,scope})).ok,true);assert.equal((await requestCapture("token","https://api.example.com","transfer",{...common,attentionLeaseId:detail.attentionLeaseId,targetMembershipId})).ok,true);assert.equal((await requestCapture("token","https://api.example.com","takeover",{...common,reason:"Operador ausente"})).ok,true);assert.deepEqual(urls,["https://api.example.com/api/v1/captures/assignment-candidates","https://api.example.com/api/v1/captures/transfer","https://api.example.com/api/v1/captures/takeover"]);assert.deepEqual(await requestCapture("token","https://api.example.com","assignmentCandidates",{schemaVersion:1,scope,actorId:targetMembershipId}),{ok:false,error:"invalid"});}finally{globalThis.fetch=old;}});

test("capture delivery instructions and repeat intent rehydrate through V4 workspace",async()=>{const old=globalThis.fetch;const calls:{url:string;body:unknown}[]=[];const instructionCommand={schemaVersion:1,scope,captureDraftId,expectedVersion:1,attentionLeaseId:detail.attentionLeaseId,deliveryInstructions:"Portón lateral",eventId:mutation.eventId,idempotencyKey:mutation.idempotencyKey,deviceId:mutation.deviceId,occurredAt:mutation.occurredAt};const mutationDetail={...detail,version:2};const workspace={schemaVersion:5,detail:{...mutationDetail,schemaVersion:2,deliveryInstructions:"Portón lateral"},customerSnapshot:null,fulfillmentSnapshot:null,repeatOrderPlan:null,selectionPlan:null,selectionProjection:null,deliveryQuote:null,paymentBasis:null,paymentIntent:null,paymentProjection:null};try{globalThis.fetch=async(input,init)=>{const url=String(input);const body=JSON.parse(String(init?.body));calls.push({url,body});return url.endsWith("/workspace")?new Response(JSON.stringify(workspace),{status:200}):new Response(JSON.stringify({schemaVersion:1,replayed:false,detail:mutationDetail,deliveryInstructions:"Portón lateral"}),{status:200});};const saved=await requestCapture("token","https://api.example.com","deliveryInstructions",instructionCommand);assert.equal(saved.ok,true);const loaded=await requestCapture("token","https://api.example.com","workspace",{schemaVersion:3,scope,captureDraftId});assert.equal(loaded.ok,true);assert.deepEqual(calls.map(({url})=>url),["https://api.example.com/api/v1/captures/delivery-instructions","https://api.example.com/api/v1/captures/workspace"]);assert.equal(rehydrateCaptureWorkspace(workspace)?.deliveryInstructions,"Portón lateral");assert.equal(rehydrateCaptureWorkspace(workspace)?.repeatOrderPlan,null);assert.deepEqual(await requestCapture("token","https://api.example.com","workspace",{schemaVersion:2,scope,captureDraftId}),{ok:false,error:"invalid"});}finally{globalThis.fetch=old;}});

test("delivery instruction history is fetched from a Capture and never applied by the client helper",async()=>{const old=globalThis.fetch;let requestBody:unknown;let url="";const request={schemaVersion:1,scope,captureDraftId};const history={schemaVersion:1,captureDraftId,items:[{deliveryInstructions:"Portón lateral",lastUsedAt:"2026-09-22T12:00:00.000Z",usageCount:2}]};try{globalThis.fetch=async(input,init)=>{url=String(input);requestBody=JSON.parse(String(init?.body));return new Response(JSON.stringify(history),{status:200});};const result=await requestCapture("token","https://api.example.com","deliveryInstructionSuggestions",request);assert.deepEqual(result,{ok:true,value:history});assert.equal(url,"https://api.example.com/api/v1/captures/delivery-instruction-suggestions");assert.deepEqual(requestBody,request);assert.deepEqual(await requestCapture("token","https://api.example.com","deliveryInstructionSuggestions",{...request,customerId:captureDraftId}),{ok:false,error:"invalid"});}finally{globalThis.fetch=old;}});

test("capture confirmation client sends V2 Order facts to the fixed bridge",async()=>{const old=globalThis.fetch;let url="";const orderId="a409ec59-9f5e-496d-a45d-b83a46b49674";const command={schemaVersion:2,scope,captureDraftId,expectedVersion:1,attentionLeaseId:detail.attentionLeaseId,orderId,shiftId:"d6f3073e-4d2d-4b9f-90ea-926e5a86ff02",tableId:null,currency:"MXN",timeZone:"America/Hermosillo",eventId:mutation.eventId,idempotencyKey:mutation.idempotencyKey,deviceId:mutation.deviceId,occurredAt:mutation.occurredAt};const confirmed={...detail,status:"confirmed",attentionStatus:"unclaimed",ownerMembershipId:null,attentionLeaseId:null,attentionLeaseExpiresAt:null,confirmedOrderId:orderId,version:2};try{globalThis.fetch=async input=>{url=String(input);return new Response(JSON.stringify({schemaVersion:1,replayed:false,detail:confirmed}),{status:200});};assert.equal((await requestCapture("token","https://api.example.com","confirm",command)).ok,true);assert.equal(url,"https://api.example.com/api/v1/captures/confirm");}finally{globalThis.fetch=old;}});

test("H10: confirm's 409 body code (e.g. CAPTURE_DELIVERY_QUOTE_INVALID) surfaces on the generic conflict result, not just for paymentIntent",async()=>{const old=globalThis.fetch;const orderId="a409ec59-9f5e-496d-a45d-b83a46b49674";const command={schemaVersion:2,scope,captureDraftId,expectedVersion:1,attentionLeaseId:detail.attentionLeaseId,orderId,shiftId:"d6f3073e-4d2d-4b9f-90ea-926e5a86ff02",tableId:null,currency:"MXN",timeZone:"America/Hermosillo",eventId:mutation.eventId,idempotencyKey:mutation.idempotencyKey,deviceId:mutation.deviceId,occurredAt:mutation.occurredAt};try{globalThis.fetch=async()=>new Response(JSON.stringify({code:"CAPTURE_DELIVERY_QUOTE_INVALID"}),{status:409});assert.deepEqual(await requestCapture("token","https://api.example.com","confirm",command),{ok:false,error:"conflict",code:"CAPTURE_DELIVERY_QUOTE_INVALID"});globalThis.fetch=async()=>new Response("{}",{status:409});assert.deepEqual(await requestCapture("token","https://api.example.com","confirm",command),{ok:false,error:"conflict"});}finally{globalThis.fetch=old;}});

test("capture confirmation context combines only authoritative scoped facts",async()=>{const old=globalThis.fetch;const urls:string[]=[];const shiftId="d6f3073e-4d2d-4b9f-90ea-926e5a86ff02";const tableId="9544c299-d25b-44ce-98ed-d30116610887";const actorId="8cc7eb84-af2a-4e84-95de-967c39af86ab";const zoneId="33333333-3333-4333-8333-333333333333";try{globalThis.fetch=async(input,init)=>{const url=String(input);urls.push(url);if(url.endsWith("/api/v1/access/branch/context")){assert.equal(init?.method,"POST");assert.deepEqual(JSON.parse(String(init?.body)),scope);return new Response(JSON.stringify({schemaVersion:1,scope,roles:["manager"],timeZone:"America/Hermosillo"}),{status:200});}if(url.includes("/api/v1/shifts/active?"))return new Response(JSON.stringify({schemaVersion:1,scope,shifts:[{schemaVersion:1,scope,shiftId,name:"Cena",status:"open",openedAt:"2026-09-22T12:00:00.000Z",openedBy:actorId,version:1}]}),{status:200});if(url.includes("/api/v1/catalog/menu?"))return new Response(JSON.stringify({schemaVersion:1,scope,catalog:{catalogVersion:"44444444-4444-4444-8444-444444444444",currency:"MXN",categories:[],products:[],modifierGroups:[],version:1,updatedAt:"2026-09-22T12:00:00.000Z",updatedBy:actorId,replayed:false}}),{status:200});return new Response(JSON.stringify({schemaVersion:1,scope,zones:[{zoneId,name:"Salón",version:1,tables:[{schemaVersion:1,scope,tableId,zoneId,name:"Mesa 1",capacity:4,shape:"round",layout:{x:0,y:0,width:2,height:2},version:1,updatedAt:"2026-09-22T12:00:00.000Z",updatedBy:actorId,replayed:false}]}]}),{status:200});};const context=await getCaptureConfirmationContext("token","https://api.example.com",confirmationScope);assert.equal(context?.currency,"MXN");assert.equal(context?.timeZone,"America/Hermosillo");assert.equal(context?.shifts[0]?.shiftId,shiftId);assert.equal(context?.tables?.[0]?.tableId,tableId);assert.equal(Object.isFrozen(context),true);assert.equal(urls.length,4);}finally{globalThis.fetch=old;}});

test("capture confirmation context fails closed on a foreign server scope",async()=>{const old=globalThis.fetch;try{globalThis.fetch=async input=>{const url=String(input);if(url.endsWith("/api/v1/access/branch/context"))return new Response(JSON.stringify({schemaVersion:1,scope,roles:["manager"],timeZone:"America/Hermosillo"}),{status:200});if(url.includes("/api/v1/shifts/active?"))return new Response(JSON.stringify({schemaVersion:1,scope,shifts:[]}),{status:200});if(url.includes("/api/v1/catalog/menu?"))return new Response(JSON.stringify({schemaVersion:1,scope:{...scope,branchId:captureDraftId},catalog:null}),{status:200});return new Response(JSON.stringify({schemaVersion:1,scope,zones:[]}),{status:200});};assert.equal(await getCaptureConfirmationContext("token","https://api.example.com",confirmationScope),undefined);}finally{globalThis.fetch=old;}});

test("capture confirmation context rejects a foreign but well-formed dining layout",async()=>{const old=globalThis.fetch;const actorId="8cc7eb84-af2a-4e84-95de-967c39af86ab";try{globalThis.fetch=async input=>{const url=String(input);if(url.endsWith("/api/v1/access/branch/context"))return new Response(JSON.stringify({schemaVersion:1,scope,roles:["manager"],timeZone:"America/Hermosillo"}),{status:200});if(url.includes("/api/v1/shifts/active?"))return new Response(JSON.stringify({schemaVersion:1,scope,shifts:[]}),{status:200});if(url.includes("/api/v1/catalog/menu?"))return new Response(JSON.stringify({schemaVersion:1,scope,catalog:{catalogVersion:"44444444-4444-4444-8444-444444444444",currency:"MXN",categories:[],products:[],modifierGroups:[],version:1,updatedAt:"2026-09-22T12:00:00.000Z",updatedBy:actorId,replayed:false}}),{status:200});return new Response(JSON.stringify({schemaVersion:1,scope:{...scope,branchId:captureDraftId},zones:[]}),{status:200});};assert.equal(await getCaptureConfirmationContext("token","https://api.example.com",confirmationScope),undefined);}finally{globalThis.fetch=old;}});

test("capture autosave replay survives reload without clearing a newer command",()=>{const values=new Map<string,string>();const store={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)},removeItem:(key:string)=>{values.delete(key)}};const typedScope=parseBranchScope(scope);assert.ok(typedScope);const command=parseAutosaveCaptureDraftCommandV1({...mutation,expectedVersion:1,attentionLeaseId:detail.attentionLeaseId,customerSnapshotRef:null,fulfillmentSnapshotRef:null});assert.ok(command);assert.ok(persistPendingCaptureAutosave(store,command));assert.equal(readPendingCaptureAutosave(store,typedScope)?.idempotencyKey,command.idempotencyKey);const newer=parseAutosaveCaptureDraftCommandV1({...command,eventId:"598b699e-1121-43e1-b35e-d4237b386b21",idempotencyKey:"4249daf8-3327-4776-b46c-0373f250dcb6"});assert.ok(newer);persistPendingCaptureAutosave(store,newer);clearPendingCaptureAutosave(store,command);assert.equal(readPendingCaptureAutosave(store,typedScope)?.idempotencyKey,newer.idempotencyKey);clearPendingCaptureAutosave(store,newer);assert.equal(readPendingCaptureAutosave(store,typedScope),undefined);});
test("capture device identity remains stable in browser storage",()=>{const values=new Map<string,string>();const store={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)},removeItem:(key:string)=>{values.delete(key)}};let calls=0;const value=captureDeviceId(store,()=>{calls+=1;return mutation.deviceId});assert.equal(captureDeviceId(store,()=>{calls+=1;return captureDraftId}),value);assert.equal(calls,1);});

const workspaceV5Base={schemaVersion:5,detail:{...detail,schemaVersion:2,version:2,deliveryInstructions:null},customerSnapshot:null,fulfillmentSnapshot:null,repeatOrderPlan:null,selectionPlan:null,selectionProjection:null,deliveryQuote:null,paymentBasis:null,paymentIntent:null,paymentProjection:null};

test("capture delivery quote uses the protected route and validates scope, capture id and V5 shape",async()=>{
  const old=globalThis.fetch;let url="";
  const quoteCommand={schemaVersion:1,scope,captureDraftId,expectedVersion:1,attentionLeaseId:detail.attentionLeaseId,eventId:mutation.eventId,idempotencyKey:mutation.idempotencyKey,deviceId:mutation.deviceId,occurredAt:mutation.occurredAt,scheduledFor:null};
  const deliveryQuote={schemaVersion:1,quoteId:"11111111-1111-4111-8111-111111111111",restaurantId:scope.restaurantId,branchId:scope.branchId,captureDraftId,addressSnapshotRef:"22222222-2222-4222-8222-222222222222",address:{postalCode:"83000",locality:"Hermosillo"},currency:"MXN",timeZone:"America/Hermosillo",quotedAt:"2026-09-24T12:00:00.000Z",scheduledFor:null,version:1,coverageStatus:"covered",zoneId:"33333333-3333-4333-8333-333333333333",feeMinor:3000,promiseStart:"2026-09-24T12:00:00.000Z",promiseEnd:"2026-09-24T12:15:00.000Z",expiresAt:"2026-09-24T12:00:00.000Z",override:null};
  const workspace={...workspaceV5Base,detail:{...workspaceV5Base.detail,version:2,fulfillmentChannel:"delivery"},deliveryQuote};
  try{
    globalThis.fetch=async input=>{url=String(input);return new Response(JSON.stringify(workspace),{status:200})};
    const result=await requestCapture("token","https://api.example.com","deliveryQuote",quoteCommand);
    assert.equal(url,"https://api.example.com/api/v1/captures/delivery-quote");
    assert.equal(result.ok,true);
    assert.deepEqual(await requestCapture("token","https://api.example.com","deliveryQuote",{...quoteCommand,scope:{...scope,branchId:captureDraftId}}),{ok:false,error:"unavailable"});
    globalThis.fetch=async()=>new Response("{}",{status:409});
    assert.deepEqual(await requestCapture("token","https://api.example.com","deliveryQuote",quoteCommand),{ok:false,error:"conflict"});
    assert.deepEqual(await requestCapture("token","https://api.example.com","deliveryQuote",{}),{ok:false,error:"invalid"});
  }finally{globalThis.fetch=old;}
});

test("capture payment intent uses the protected route and validates scope, capture id and V5 shape",async()=>{
  const old=globalThis.fetch;let url="";let requestBody:unknown;
  const intentCommand={schemaVersion:1,scope,captureDraftId,expectedVersion:1,attentionLeaseId:detail.attentionLeaseId,eventId:mutation.eventId,idempotencyKey:mutation.idempotencyKey,deviceId:mutation.deviceId,occurredAt:mutation.occurredAt,method:"cash",tenderedAmountMinor:9000,tipMinor:500};
  const workspace={...workspaceV5Base,detail:{...workspaceV5Base.detail,version:2},paymentIntent:{schemaVersion:1,method:"cash",tenderedAmountMinor:9000,tipMinor:500},paymentProjection:{method:"cash",timing:"now",currency:"MXN",itemsSubtotalMinor:9000,deliveryFeeMinor:0,orderTotalMinor:9000,tenderedAmountMinor:9000,changeDueMinor:0,tipMinor:500,status:"ready"}};
  try{
    globalThis.fetch=async(input,init)=>{url=String(input);requestBody=JSON.parse(String(init?.body));return new Response(JSON.stringify(workspace),{status:200})};
    const result=await requestCapture("token","https://api.example.com","paymentIntent",intentCommand);
    assert.equal(url,"https://api.example.com/api/v1/captures/payment-intent");
    assert.deepEqual(requestBody,intentCommand);
    assert.equal(result.ok,true);
    assert.equal(rehydrateCaptureWorkspace(workspace)?.paymentProjection?.changeDueMinor,0);
    assert.deepEqual(await requestCapture("token","https://api.example.com","paymentIntent",{...intentCommand,captureDraftId:"9544c299-d25b-44ce-98ed-d30116610887"}),{ok:false,error:"unavailable"});
    globalThis.fetch=async()=>new Response("{}",{status:409});
    assert.deepEqual(await requestCapture("token","https://api.example.com","paymentIntent",intentCommand),{ok:false,error:"conflict"});
    assert.deepEqual(await requestCapture("token","https://api.example.com","paymentIntent",{...intentCommand,method:"transfer",tenderedAmountMinor:9000}),{ok:false,error:"invalid"});
  }finally{globalThis.fetch=old;}
});

test("deep link draftId validation accepts only canonical UUID strings", () => {
  assert.equal(parseInitialDraftId(captureDraftId), captureDraftId);
  assert.equal(parseInitialDraftId(captureDraftId.toUpperCase()), captureDraftId);
  assert.equal(parseInitialDraftId("not-a-uuid"), undefined);
  assert.equal(parseInitialDraftId(""), undefined);
  assert.equal(parseInitialDraftId([captureDraftId]), undefined);
  assert.equal(parseInitialDraftId(undefined), undefined);
});

test("deep link workspace resolution handles valid workspace, absent detail and errors without claiming", () => {
  const valid = resolveLinkedCaptureDraft({ ok: true, value: workspaceV5Base });
  assert.equal(valid.ok, true);
  if (valid.ok) assert.equal(valid.workspace.detail.captureDraftId, captureDraftId);
  assert.deepEqual(resolveLinkedCaptureDraft({ ok: true, value: { schemaVersion: 5 } }), { ok: false, error: "missing" });
  assert.deepEqual(resolveLinkedCaptureDraft({ ok: true, value: { schemaVersion: 5, detail: null } }), { ok: false, error: "missing" });
  assert.deepEqual(resolveLinkedCaptureDraft({ ok: true, value: { schemaVersion: 5, detail: { bad: true } } }), { ok: false, error: "unavailable" });
  assert.deepEqual(resolveLinkedCaptureDraft({ ok: false, error: "missing" }), { ok: false, error: "missing" });
  assert.deepEqual(resolveLinkedCaptureDraft({ ok: false, error: "denied" }), { ok: false, error: "denied" });
});
