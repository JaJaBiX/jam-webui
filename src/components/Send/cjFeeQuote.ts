import { AmountSats } from '../../libs/JmWalletApi'
import * as ObwatchApi from '../../libs/JmObwatchApi'
import { isAbsoluteOffer, isRelativeOffer, isValidNumber } from '../../utils'

export type CjFeeMode = 'auto' | 'manual'

export interface MatchingOffer extends ObwatchApi.Offer {
  effectiveFeeSats: AmountSats
  effectiveFeeRate: number
  grossCjFeeSats: AmountSats
}

export type CjFeeLimitKind = 'absolute' | 'relative'

export interface AutoCjFeeQuote {
  amountSats: AmountSats
  numCollaborators: number
  excessLiquidity: number
  requiredOffers: number
  matchingOffers: MatchingOffer[]
  selectedOffers: MatchingOffer[]
  maxCjFeeAbs: AmountSats
  maxCjFeeRel: number
  thresholdFeeType?: CjFeeLimitKind
  estimatedMaxCollaboratorFee: AmountSats
  calculatedAt: number
  isReady: boolean
}

interface BuildAutoCjFeeQuoteArgs {
  offers: ObwatchApi.Offer[]
  amountSats: AmountSats | null | undefined
  numCollaborators: number | null | undefined
  excessLiquidity: number
}

export const parseOfferCjFee = (offer: ObwatchApi.Offer): number | null => {
  const parsed = typeof offer.cjfee === 'number' ? offer.cjfee : parseFloat(offer.cjfee)
  return isValidNumber(parsed) && parsed >= 0 ? parsed : null
}

export const effectiveFeeSats = (offer: ObwatchApi.Offer, amountSats: AmountSats): AmountSats | null => {
  const cjfee = parseOfferCjFee(offer)
  if (cjfee === null) return null

  if (isAbsoluteOffer(offer.ordertype)) {
    return Math.ceil(cjfee)
  }

  if (isRelativeOffer(offer.ordertype)) {
    return Math.ceil(amountSats * cjfee)
  }

  return null
}

export const effectiveTakerFeeSats = (offer: ObwatchApi.Offer, amountSats: AmountSats): AmountSats | null => {
  const grossFeeSats = effectiveFeeSats(offer, amountSats)
  if (grossFeeSats === null) return null
  if (!isValidNumber(offer.txfee)) return null

  return grossFeeSats - offer.txfee
}

export const isOfferWithinManualLimits = (
  offer: MatchingOffer,
  maxCjFeeAbs: AmountSats | undefined,
  maxCjFeeRel: number | undefined,
): boolean => {
  if (!isValidNumber(maxCjFeeAbs) || !isValidNumber(maxCjFeeRel)) return false

  return offer.effectiveFeeSats <= maxCjFeeAbs! || offer.effectiveFeeRate <= maxCjFeeRel!
}

export const maxAcceptedFeeSats = (
  amountSats: AmountSats | null | undefined,
  maxCjFeeAbs: AmountSats | undefined,
  maxCjFeeRel: number | undefined,
): AmountSats | null => {
  if (!isValidNumber(amountSats) || amountSats! <= 0) return null
  if (!isValidNumber(maxCjFeeAbs) || !isValidNumber(maxCjFeeRel)) return null

  return Math.max(maxCjFeeAbs!, Math.ceil(amountSats! * maxCjFeeRel!))
}

export const estimatedMaxCollaboratorFeeFromLimits = (
  amountSats: AmountSats | null | undefined,
  numCollaborators: number | null | undefined,
  maxCjFeeAbs: AmountSats | undefined,
  maxCjFeeRel: number | undefined,
): AmountSats | null => {
  const maxFeePerCollaborator = maxAcceptedFeeSats(amountSats, maxCjFeeAbs, maxCjFeeRel)
  if (maxFeePerCollaborator === null) return null
  if (!isValidNumber(numCollaborators) || numCollaborators! <= 0) return null

  return Math.min(maxFeePerCollaborator * numCollaborators!, amountSats!)
}

export const matchingOffersForAmount = (offers: ObwatchApi.Offer[], amountSats: AmountSats | null | undefined) => {
  if (!isValidNumber(amountSats) || amountSats! <= 0) return []

  return offers
    .map((offer) => {
      if (!isAbsoluteOffer(offer.ordertype) && !isRelativeOffer(offer.ordertype)) return null
      if (!isValidNumber(offer.minsize) || !isValidNumber(offer.maxsize)) return null
      if (!isValidNumber(offer.txfee)) return null
      if (offer.minsize >= amountSats! || offer.maxsize <= amountSats!) return null

      const grossFeeSats = effectiveFeeSats(offer, amountSats!)
      if (grossFeeSats === null) return null
      const feeSats = effectiveTakerFeeSats(offer, amountSats!)
      if (feeSats === null) return null

      return {
        ...offer,
        effectiveFeeSats: feeSats,
        effectiveFeeRate: feeSats / amountSats!,
        grossCjFeeSats: grossFeeSats,
      } as MatchingOffer
    })
    .filter((offer): offer is MatchingOffer => offer !== null)
}

export const cheapestOfferPerCounterparty = (offers: MatchingOffer[]) => {
  const offersByCounterparty = new Map<string, MatchingOffer>()

  offers.forEach((offer) => {
    const current = offersByCounterparty.get(offer.counterparty)
    if (
      !current ||
      offer.effectiveFeeSats < current.effectiveFeeSats ||
      (offer.effectiveFeeSats === current.effectiveFeeSats && offer.fidelity_bond_value > current.fidelity_bond_value)
    ) {
      offersByCounterparty.set(offer.counterparty, offer)
    }
  })

  return Array.from(offersByCounterparty.values())
}

export const sortOffersForFeeThreshold = (offers: MatchingOffer[]) => {
  return [...offers].sort((lhs, rhs) => {
    if (lhs.effectiveFeeSats !== rhs.effectiveFeeSats) {
      return lhs.effectiveFeeSats - rhs.effectiveFeeSats
    }

    return rhs.fidelity_bond_value - lhs.fidelity_bond_value
  })
}

export const offersForTakerSelection = (offers: MatchingOffer[]) => {
  return sortOffersForFeeThreshold(cheapestOfferPerCounterparty(offers))
}

export const buildAutoCjFeeQuote = ({
  offers,
  amountSats,
  numCollaborators,
  excessLiquidity,
}: BuildAutoCjFeeQuoteArgs): AutoCjFeeQuote | null => {
  if (!isValidNumber(amountSats) || amountSats! <= 0) return null
  if (!isValidNumber(numCollaborators) || numCollaborators! <= 0) return null

  const normalizedExcessLiquidity = Math.max(0, Math.floor(excessLiquidity || 0))
  const requiredOffers = numCollaborators! + normalizedExcessLiquidity
  const matchingOffers = matchingOffersForAmount(offers, amountSats!)
  const uniqueCounterpartyOffers = offersForTakerSelection(matchingOffers)
  const selectedOffers = uniqueCounterpartyOffers.slice(0, requiredOffers)
  const thresholdOffer = selectedOffers[selectedOffers.length - 1]
  const maxCjFeeAbs = Math.max(thresholdOffer?.effectiveFeeSats ?? 0, 0)
  const maxCjFeeRel = maxCjFeeAbs > 0 ? maxCjFeeAbs / amountSats! : 0
  const thresholdFeeType =
    thresholdOffer && isAbsoluteOffer(thresholdOffer.ordertype)
      ? 'absolute'
      : thresholdOffer && isRelativeOffer(thresholdOffer.ordertype)
        ? 'relative'
        : undefined

  return {
    amountSats: amountSats!,
    numCollaborators: numCollaborators!,
    excessLiquidity: normalizedExcessLiquidity,
    requiredOffers,
    matchingOffers,
    selectedOffers,
    maxCjFeeAbs,
    maxCjFeeRel,
    thresholdFeeType,
    estimatedMaxCollaboratorFee: Math.min(maxCjFeeAbs * numCollaborators!, amountSats!),
    calculatedAt: Date.now(),
    isReady: selectedOffers.length >= requiredOffers,
  }
}

export const isAutoCjFeeQuoteReady = (
  quote: AutoCjFeeQuote | undefined,
  amountSats: AmountSats | null | undefined,
  numCollaborators: number | null | undefined,
) => {
  return (
    quote?.isReady === true &&
    isValidNumber(amountSats) &&
    isValidNumber(numCollaborators) &&
    quote.amountSats === amountSats &&
    quote.numCollaborators === numCollaborators
  )
}
