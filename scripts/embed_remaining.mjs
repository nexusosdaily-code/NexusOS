// Explicit local import of reviewed WNSP source or wiki text.
import { reportEmbeddingError, runEmbedding } from "./embed-source-files.mjs";

runEmbedding(process.argv.slice(2), ["wnsp-wiki", "wnsp_v7"]).catch(reportEmbeddingError);
