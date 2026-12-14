import type { Server } from "node:http";

export declare const PREFIX: string;
/** Start a static server for `root` on `port`; resolves with the server once listening. */
export declare function startServer(root: string, port: number): Promise<Server>;
