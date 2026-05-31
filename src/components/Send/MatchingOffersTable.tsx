import { useMemo, useState } from 'react'
import * as rb from 'react-bootstrap'
import { useTranslation } from 'react-i18next'
import * as ObwatchApi from '../../libs/JmObwatchApi'
import Sprite from '../Sprite'
import { offerToTableEntry, OrderbookEntriesTable } from '../Orderbook'

interface MatchingOffersTableProps {
  offers: ObwatchApi.Offer[]
  fidelityBonds?: Map<string, ObwatchApi.FidelityBond>
  isLoading: boolean
  errorMessage?: string
  emptyMessage: string
}

export default function MatchingOffersTable({
  offers,
  fidelityBonds,
  isLoading,
  errorMessage,
  emptyMessage,
}: MatchingOffersTableProps) {
  const { t, i18n } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)

  const tableEntries = useMemo(
    () => offers.map((offer) => offerToTableEntry(offer, fidelityBonds?.get(offer.counterparty), i18n)),
    [offers, fidelityBonds, i18n],
  )

  return (
    <div className="mt-4">
      <rb.Button
        variant="link"
        className="unstyled d-flex justify-content-between align-items-center w-100 px-0 py-2 border-0 border-top border-bottom rounded-0"
        onClick={() => setIsOpen((current) => !current)}
      >
        <span>
          {t('send.matching_offers.title', {
            count: offers.length,
          })}
        </span>
        <Sprite symbol={`caret-${isOpen ? 'up' : 'down'}`} width="20" height="20" />
      </rb.Button>

      <rb.Collapse in={isOpen}>
        <div className="pt-3">
          {isLoading ? (
            <rb.Placeholder as="div" animation="wave">
              <rb.Placeholder xs={12} className="py-3" />
            </rb.Placeholder>
          ) : errorMessage ? (
            <rb.Alert variant="warning" className="mb-0">
              {errorMessage}
            </rb.Alert>
          ) : offers.length === 0 ? (
            <rb.Alert variant="info" className="mb-0">
              {emptyMessage}
            </rb.Alert>
          ) : (
            <OrderbookEntriesTable entries={tableEntries} />
          )}
        </div>
      </rb.Collapse>
    </div>
  )
}
