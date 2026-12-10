import type { Config } from "./config";

export interface AppEnv {
  Bindings: Env;
  Variables: {
    accessCodeId: string;
    config: Config;
    ipHash: string;
  };
}
