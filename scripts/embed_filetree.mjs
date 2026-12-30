// Explicit local source import. Does not walk the workspace or sign in.
import { reportEmbeddingError, runEmbedding } from "./embed-source-files.mjs";

runEmbedding(process.argv.slice(2)).catch(reportEmbeddingError);
