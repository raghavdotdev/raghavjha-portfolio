// Operator-only command. Never put database credentials in the peer worker.
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { licensedStreamEditions } from "./stream-editions.mjs";
import { editionPublication } from "./edition-publication.mjs";

const {values}=parseArgs({options:{edition:{type:"string"},"confirm-publish":{type:"boolean"}}});
if (!values.edition || !values["confirm-publish"]) throw new Error("Specify one reviewed edition ID and --confirm-publish.");
const item=licensedStreamEditions().find(e=>e.id===values.edition);
const record=editionPublication(item,true);
const url=process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret=process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
if(!url || !secret) throw new Error("Configure the database URL and operator service credential in a separate operator environment.");
const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
const {error}=await db.from("licensed_stream_editions").upsert(record,{onConflict:"id"});
if(error) throw new Error("Could not publish this reviewed edition. Check the database migration and operator credentials.");
console.log("Published reviewed edition "+record.id+". Refresh provider discovery to find matching sources.");
