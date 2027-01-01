import { join } from "node:path";
import { toast } from "../../components/toast";
import { getConfigRoot } from "../config-paths";
import { createAuth } from "./auth";
import { renewLogin } from "./oauth";

/** Who is signed in here, for this whole run of the CLI. */
export const auth = createAuth({
  file: join(getConfigRoot(), "auth.json"),
  renew: renewLogin,
  onUnsaved: () => {
    toast.warning("Your login can't be saved", {
      description: `You are signed in until you close newcode. Check that ${getConfigRoot()} can be written and that the disk isn't full.`,
      duration: 12_000,
    });
  },
});
