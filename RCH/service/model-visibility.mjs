// Evaluate the configured route before publishing it or resolving an account grant.
export function isOwnerModel(model) {
  return [model?.id, model?.upstreamModel, model?.provider, model?.bridge?.kind, model?.bridge?.model]
    .some(value => typeof value === 'string' && /^(?:codegpt(?:$|[-/ ])|glm[- .]?5[.]3(?:$|[-/ ]))/i.test(value));
}

export function canUseModel(model, email) {
  if (!isOwnerModel(model)) return true;
  const owner = process.env.REACH_PRIVATE_MODEL_EMAIL?.trim().toLowerCase();
  return !!owner && typeof email === 'string' && email.trim().toLowerCase() === owner;
}
