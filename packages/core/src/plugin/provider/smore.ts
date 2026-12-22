import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"

// S’more's own models need no key: the desktop app signs the gateway in (`providers.smore` with
// `identity` in the global config), so `smore` is not listed here.
const smoreIntegrations = [
  { id: "venice", name: "Venice", label: "Venice API key" },
  { id: "bailian-token-plan", name: "Alibaba Cloud Model Studio", label: "Model Studio API key" },
] as const

export const SmoreOpenWorkPlugin = define({
  id: "opencode.provider.smore",
  effect: Effect.fn(function* (ctx) {
    yield* ctx.integration.transform((editor) => {
      for (const item of smoreIntegrations) {
        editor.update(item.id, (integration) => {
          integration.name = item.name
        })
        editor.method.update({
          integrationID: item.id,
          method: { type: "key", label: item.label },
        })
      }
    })
  }),
})
