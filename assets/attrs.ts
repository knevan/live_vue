import { h } from "vue"
import { mapValues, fromUtf8Base64 } from "./utils.js"
import type { Operation } from "./jsonPatch.js"
import { decodeCompactJson, decodeCompactPatch } from "./compactPatch.js"

export type SlotMap = Record<string, (slotProps?: Record<string, any>) => any>

/**
 * Parses the JSON object from the element's attribute and returns them as an object.
 */
export const getAttributeJson = (el: HTMLElement, attributeName: string): Record<string, any> | null => {
  const data = el.getAttribute(attributeName)
  return data ? JSON.parse(data) : null
}

/**
 * Parses the slots from the element's attributes and returns them as a record.
 * The slots are parsed from the "data-slots" attribute.
 * The slots are converted to a function that returns a div with the innerHTML set to the base64 decoded slot.
 */
export const getSlots = (el: HTMLElement): SlotMap => {
  const dataSlots = getAttributeJson(el, "data-slots")
  if (!dataSlots) return {}
  return mapValues(dataSlots, base64 => {
    const innerHTML = fromUtf8Base64(base64).trim()
    return () => h("div", { innerHTML })
  })
}

export const getDiff = (el: HTMLElement, attributeName: string): Operation[] => {
  return decodeCompactPatch(el.getAttribute(attributeName))
}

/**
 * Parses the event handlers from the element's attributes and returns them as a record.
 * The handlers are parsed from the "data-handlers" attribute.
 * The handlers are converted to snake case and returned as a record.
 * A special case is made for the "JS.push" event, where the event is replaced with $event.
 */
export const getHandlers = (el: HTMLElement, liveSocket: any): Record<string, (event: any) => void> => {
  const handlers = getAttributeJson(el, "data-handlers")
  if (!handlers) return {}
  const result: Record<string, (event: any) => void> = {}
  for (const handlerName in handlers) {
    const ops = handlers[handlerName]
    const snakeCaseName = `on${handlerName.charAt(0).toUpperCase() + handlerName.slice(1)}`
    let parsedOps: [string, any, ...any[]][] | null = null
    let needsEventValue = false
    result[snakeCaseName] = event => {
      if (parsedOps === null) {
        parsedOps = JSON.parse(ops)
        needsEventValue = parsedOps!.some(([op, args]) => op === "push" && !args?.value)
      }
      if (!needsEventValue) {
        liveSocket.execJS(el, ops)
        return
      }
      // Replace missing value on JS.push with the dispatched event/value without mutating cached ops
      const replacedOps = parsedOps!.map(([op, args, ...other]) =>
        op === "push" && !args?.value ? [op, { ...args, value: event }, ...other] : [op, args, ...other]
      )
      liveSocket.execJS(el, JSON.stringify(replacedOps))
    }
  }
  return result
}

/**
 * Parses the props from the element's attributes and returns them as an object.
 * The props are parsed from the "data-props" attribute.
 * The props are merged with the event handlers from the "data-handlers" attribute.
 */
export const getProps = (el: HTMLElement, liveSocket: any): Record<string, any> => ({
  ...decodeCompactJson(el.getAttribute("data-props") || "{}"),
  ...getHandlers(el, liveSocket),
})

export const getElementId = (el: HTMLElement): string | null => el.id || el.getAttribute("id")
