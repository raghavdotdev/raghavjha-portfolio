// Print only reviewed metadata for the database operator; never peer descriptors.
import { licensedStreamEditions } from "./stream-editions.mjs";
import { editionPublication } from "./edition-publication.mjs";
const items = licensedStreamEditions();
if (!items.length) throw new Error("No valid operator-reviewed editions configured.");
console.log(JSON.stringify(items.map(item=>editionPublication(item)),null,2));
