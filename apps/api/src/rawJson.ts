import type { FastifyInstance } from "fastify";

/** Hands JSON bodies over as bytes. Webhook signatures cover the exact bytes that were sent. */
export function useRawJson(scope: FastifyInstance) {
  scope.removeAllContentTypeParsers();
  scope.addContentTypeParser("application/json", { parseAs: "buffer", bodyLimit: 1_048_576 }, (_req, body, done) =>
    done(null, body),
  );
}
