import { deepStrictEqual } from "node:assert";
import ro from "../messages/ro.json";
import en from "../messages/en.json";
import { messageKeys } from "./message-keys";

const keys = messageKeys(ro);
deepStrictEqual(messageKeys(en), keys, "English (+) and Romanian (-) message keys must match");
console.log(`RO and EN: ${keys.length} matching message keys.`);
