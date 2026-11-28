import { APIError, type CollectionBeforeChangeHook, type PayloadRequest } from "payload";
export const primaryProjectionToken = Symbol("crm-primary-projection");
export const isPrimaryProjection = (req: Partial<PayloadRequest>) =>
  req.context?.crmPrimaryProjection === primaryProjectionToken;
export const guardPrimaryProjection: CollectionBeforeChangeHook = ({
  operation,
  data,
  originalDoc,
  req,
}) => {
  if (
    operation === "update" &&
    !isPrimaryProjection(req) &&
    "nextFollowUp" in data &&
    (data.nextFollowUp ?? null) !== (originalDoc?.nextFollowUp ?? null)
  )
    throw new APIError("主跟进时间由事项统一保存，请使用主跟进操作区。", 409);
  return data;
};
