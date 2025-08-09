import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getChanges, getJobs } from "./api.ts";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({
  name: "Stask",
  version: "1.0.0",
});

server.tool(
  "get-a-job",
  { query: z.string() },
  async (args: { query: string }) => {
    const jobs = await getJobs(args.query);
    return {
      content: [{ type: "text", text: jobs }],
    };
  }
);

server.tool(
  "get-review",
  {
    query: z.string(),
  },
  async (args: { query: string }) => {
    const review = await getChanges(args.query);
    return {
      content: [{ type: "text", text: review }],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
