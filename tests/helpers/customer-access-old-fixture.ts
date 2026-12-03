import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { customerHash } from "../../src/lib/customer";

/** Raw legacy rows avoid current business hooks querying post-A1 notification columns. */
export async function oldAccessFixture(p: Payload) {
  const db = (p.db as unknown as PostgresAdapter).pool;
  const one = async (sql: string, values: unknown[]) =>
    (await db.query<{ id: number }>(sql, values)).rows[0].id;
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional legacy upgrade operator",
      email: randomUUID() + "@example.invalid",
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  async function customer() {
    const email = randomUUID() + "@example.invalid";
    const id = await one(
      "INSERT INTO customer_accounts(email,active,verified_at) VALUES($1,true,now()) RETURNING id",
      [email],
    );
    const session = await one(
      "INSERT INTO customer_sessions(customer_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 day') RETURNING id",
      [id, customerHash(randomUUID().repeat(2))],
    );
    return { id, email, customerSessionID: session };
  }
  const legacy = await customer(),
    outsider = await customer();
  const inquiry = await one(
    "INSERT INTO inquiries(reference,request_key,content_hash,name,email,city,status) VALUES($1,$2,$3,$4,$5,'Shanghai','new') RETURNING id",
    [randomUUID(), randomUUID(), randomUUID(), "Fictional old inquiry", legacy.email],
  );
  const c = await one(
    "INSERT INTO service_cases(inquiry_id,title,stage,revision,customer_summary) VALUES($1,'Fictional old case','accepted',1,'Old public scope') RETURNING id",
    [inquiry],
  );
  const quote = await one(
    "INSERT INTO service_quotes(service_case_id,dedupe,revision,status,title,scope,included,excluded,terms,currency,lines," +
      "total_minor,expires_at,sent_at,confirmed_at,confirmed_by_id,created_by_id) " +
      "VALUES($1,$2,1,'accepted','Old quote','Old scope','Old included','Old excluded','Old terms','CNY',$3::jsonb,100,now()+interval '1 day',now(),now(),$4,$5) RETURNING id",
    [
      c,
      randomUUID(),
      JSON.stringify([{ label: "Old help", quantity: 1, unitMinor: 100 }]),
      legacy.id,
      admin.id,
    ],
  );
  await db.query("UPDATE service_cases SET latest_quote_id=$1,accepted_quote_id=$1 WHERE id=$2", [
    quote,
    c,
  ]);
  const key = randomUUID();
  const event = await one(
    "INSERT INTO service_events(service_case_id,dedupe,action,customer_id,detail) VALUES($1,$2,'confirm',$3,$4::jsonb) RETURNING id",
    [c, `customer:${legacy.id}:${key}`, legacy.id, JSON.stringify({ quote })],
  );
  const link = await one(
    "INSERT INTO customer_inquiry_links(customer_id,inquiry_id,verified_by_id,verification_reason,verified_at,active,dedupe) " +
      "VALUES($1,$2,$3,'Fictional old identity evidence',now(),true,$4) RETURNING id",
    [legacy.id, inquiry, admin.id, randomUUID()],
  );
  await db.query(
    "INSERT INTO workflow_events(key,type,inquiry_id,title) VALUES($1,'quote-confirmed',$2,'Old confirmation')",
    [randomUUID(), inquiry],
  );
  await db.query(
    "INSERT INTO workflow_customer_notifications(key,customer_id,inquiry_id,type,title) VALUES($1,$2,$3,'quote-confirmed','Old notice')",
    [randomUUID(), legacy.id, inquiry],
  );
  return { legacy, outsider, c, quote, event, key, link, adminID: admin.id };
}
