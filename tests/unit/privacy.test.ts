import { test, expect } from "vitest";
import { deliveryToken, hashToken } from "../../src/server/booking/crypto";
import { resolveDeliveryLink } from "../../src/server/booking/notifications";

test("retryable instructions are not bearer links", () => {
  const {nonce, raw, hash} = deliveryToken();
  const link = {url:"https://example.invalid/#MAIL_TOKEN",nonce};
  expect(JSON.stringify(link)).not.toContain(raw);
  expect(hashToken(nonce)).not.toEqual(hash);
  expect(hashToken(resolveDeliveryLink(link).split("#")[1])).toEqual(hash);
  expect(deliveryToken().raw).not.toEqual(raw);
});
