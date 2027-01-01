/**
 * What newcode does before anything else, in a file of its own: the app is
 * only loaded after it.
 */
import { restartWithoutSecrets } from "./lib/own-env";

restartWithoutSecrets();
