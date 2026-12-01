export const dynamic = 'force-dynamic'

import { notFound } from 'next/navigation'
import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase'
import { isLegacyStripePayment } from '@/lib/stripe'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import FulfillButton from '@/components/admin/FulfillButton'
import MarkPaidButton from '@/components/admin/MarkPaidButton'
import RefundPanel from '@/components/admin/RefundPanel'
import { Pencil } from 'lucide-react'
import PrintLabelButton from '@/components/admin/PrintLabelButton'
import PrintReceiptButton from '@/components/admin/PrintReceiptButton'
import PrintBothButton from '@/components/admin/PrintBothButton'
import ShipButton from '@/components/admin/ShipButton'
import OutForDeliveryButton from '@/components/admin/OutForDeliveryButton'
import OrderNotes from '@/components/admin/OrderNotes'
import FetchStripeFeeButton from '@/components/admin/FetchStripeFeeButton'
import PostageEntryButton from '@/components/admin/PostageEntryButton'
import DeleteOrderButton from '@/components/admin/DeleteOrderButton'
import { trackingUrl } from '@/lib/tracking'
import type { Order, OrderItem, PaymentEvent } from '@/types'
import { CUSTOM_CLICKER_COLORS, PAYMENT_METHODS } from '@/types'
import { getPeople, personLabel } from '@/lib/people'
import { requirePage } from '@/lib/rbac'

const statusVariant: Record<string, 'green' | 'pink' | 'navy' | 'red'> = {
  paid: 'pink',
  fulfilled: 'green',
  shipped: 'green',
  out_for_delivery: 'green',
  pending: 'navy',
  cancelled: 'red',
}

const eventLabel: Record<string, { label: string; color: string }> = {
  payment_captured: { label: 'Payment captured',     color: 'text-green-600' },
  refund_issued:    { label: 'Refund issued',         color: 'text-red-500' },
  stripe_fee:       { label: 'Stripe processing fee', color: 'text-orange-500' },
  postage_cost:     { label: 'Postage',               color: 'text-orange-500' },
}

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage('orders.view')
  const { id } = await params
  const people = await getPeople()
  const db = createAdminClient()
  const { data } = await db.from('orders').select('*, order_items(*), payment_events(*)').eq('id', id).single()
  if (!data) notFound()

  const order = data as Order & { order_items: OrderItem[]; payment_events: PaymentEvent[] }
  const events: PaymentEvent[] = (order.payment_events ?? []).sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  )
  const totalRefunded = events.filter((e) => e.type === 'refund_issued').reduce((s, e) => s + e.amount, 0)
  const canRefund = (order.status === 'paid' || order.status === 'fulfilled') && !!order.stripe_payment_intent_id
  const legacyStripeAccount = isLegacyStripePayment(order.stripe_payment_intent_id)

  return (
    <div className="max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-black text-navy">Order #{order.id.slice(0, 8).toUpperCase()}</h1>
          <p className="text-navy/50 text-sm">{new Date(order.created_at).toLocaleString('en-US')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={statusVariant[order.status] ?? 'navy'} className="text-sm px-4 py-1">{order.status}</Badge>
          {order.fulfillment_type === 'shipping' && (
            <PrintLabelButton order={order} />
          )}
          <PrintReceiptButton order={order} />
          {order.fulfillment_type === 'shipping' && (
            <PrintBothButton order={order} />
          )}
          <Link href={`/admin/orders/${order.id}/edit`}>
            <Button variant="outline" size="sm"><Pencil size={14} className="mr-1.5" />Edit</Button>
          </Link>
        </div>
      </div>

      <div className="space-y-5">
        {/* Customer */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
          <h2 className="font-black text-navy mb-3">Customer</h2>
          <p className="font-semibold text-navy">{order.customer_name}</p>
          <p className="text-navy/60 text-sm">{order.email}</p>
        </div>

        {/* Fulfillment */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
          {order.fulfillment_type === 'pickup' ? (
            <>
              <h2 className="font-black text-navy mb-3">Pickup</h2>
              <p className="text-navy/80 text-sm">{order.pickup_location}</p>
              {order.shipping_address?.line1 && (
                <>
                  <h3 className="font-bold text-navy text-sm mt-4 mb-1">Drop-off Address</h3>
                  <p className="text-navy/80 text-sm leading-relaxed">
                    {order.shipping_address.line1}<br />
                    {order.shipping_address.line2 && <>{order.shipping_address.line2}<br /></>}
                    {order.shipping_address.city}, {order.shipping_address.state} {order.shipping_address.postal_code}
                  </p>
                </>
              )}
            </>
          ) : (
            <>
              <h2 className="font-black text-navy mb-3">Shipping Address</h2>
              <p className="text-navy/80 text-sm leading-relaxed">
                {order.shipping_address.line1}<br />
                {order.shipping_address.line2 && <>{order.shipping_address.line2}<br /></>}
                {order.shipping_address.city}, {order.shipping_address.state} {order.shipping_address.postal_code}<br />
                {order.shipping_address.country}
              </p>
            </>
          )}
        </div>

        {/* Attribution */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-black text-navy">Attribution</h2>
            <Link href={`/admin/orders/${order.id}/edit`} className="text-purple font-bold text-xs hover:text-pink transition-colors">
              Edit →
            </Link>
          </div>
          <div className="grid grid-cols-3 gap-4 text-sm">
            <div>
              <p className="text-xs font-bold text-navy/50 uppercase tracking-wide mb-1">
                Sales Rep{order.sales_reps && order.sales_reps.length > 1 ? `s (split ${(100 / order.sales_reps.length).toFixed(0)}% each)` : ''}
              </p>
              <p className="text-navy font-semibold">
                {order.sales_reps && order.sales_reps.length > 0
                  ? order.sales_reps.map((r) => personLabel(people, r)).join(', ')
                  : <span className="text-navy/40 font-normal">— not set —</span>}
              </p>
            </div>
            <div>
              <p className="text-xs font-bold text-navy/50 uppercase tracking-wide mb-1">Payment Method</p>
              <p className="text-navy font-semibold">
                {order.payment_method === 'other'
                  ? (order.payment_method_other || 'Other')
                  : (PAYMENT_METHODS.find((m) => m.value === order.payment_method)?.label ?? <span className="text-navy/40 font-normal">— not set —</span>)}
              </p>
            </div>
            {(order.payment_method === 'cash' || order.payment_method === 'other') && (
              <div>
                <p className="text-xs font-bold text-navy/50 uppercase tracking-wide mb-1">Cash Holder</p>
                <p className="text-navy font-semibold">
                  {order.cash_holder
                    ? personLabel(people, order.cash_holder)
                    : <span className="text-navy/40 font-normal">— not set —</span>}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Notes */}
        <OrderNotes orderId={order.id} initialNotes={order.notes} />

        {/* Items */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
          <h2 className="font-black text-navy mb-3">Items</h2>
          <div className="space-y-2">
            {order.order_items.map((item) => (
              <div key={item.id} className="flex justify-between text-sm">
                <div className="text-navy">
                  <p>{item.product_name} {item.variant_label ? `(${item.variant_label})` : ''} × {item.quantity}</p>
                  {item.personalization_text && (
                    <p className="text-xs text-navy/60 mt-0.5">Personalization: <span className="font-semibold text-navy">{item.personalization_text}</span></p>
                  )}
                </div>
                <span className="font-semibold text-navy">${(item.unit_price * item.quantity).toFixed(2)}</span>
              </div>
            ))}
            <div className="border-t pt-2 space-y-1 text-sm">
              <div className="flex justify-between text-navy/60"><span>Subtotal</span><span>${order.subtotal?.toFixed(2)}</span></div>
              <div className="flex justify-between text-navy/60"><span>Shipping</span><span>{order.shipping_cost === 0 ? 'FREE' : `$${order.shipping_cost?.toFixed(2)}`}</span></div>
              {(order.discount_amount ?? 0) > 0 && (
                <div className="flex justify-between text-green-600"><span>Discount</span><span>−${order.discount_amount?.toFixed(2)}</span></div>
              )}
              <div className="flex justify-between font-black text-base border-t pt-1">
                <span>Total</span><span className="text-pink">${order.total?.toFixed(2)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Custom clicker details */}
        {order.order_items.some((item) => item.customization) && (
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
            <h2 className="font-black text-navy mb-4">Custom Clicker Details</h2>
            <div className="space-y-5">
              {order.order_items.filter((item) => item.customization).map((item) => {
                const raw = item.customization!
                const c = typeof raw === 'string' ? JSON.parse(raw) : raw
                return (
                  <div key={item.id} className="flex items-start gap-6">
                    <img
                      src={c.logoUrl}
                      alt="Business logo"
                      className="w-20 h-20 object-contain border border-gray-200 rounded-xl bg-gray-50 p-1 flex-shrink-0"
                    />
                    <div className="space-y-3">
                      <p className="text-sm font-semibold text-navy">{item.product_name} × {item.quantity}</p>
                      <div>
                        <p className="text-xs text-navy/50 mb-1.5">Primary Color</p>
                        <span className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border-2 border-purple bg-purple/5 text-sm font-semibold text-navy">
                          <span className="w-4 h-4 rounded-full border border-gray-300 flex-shrink-0" style={{ backgroundColor: CUSTOM_CLICKER_COLORS.find((col) => col.name === c.color1)?.hex ?? '#ccc' }} />
                          {c.color1}
                        </span>
                      </div>
                      <div>
                        <p className="text-xs text-navy/50 mb-1.5">Accent Color</p>
                        <span className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border-2 border-purple bg-purple/5 text-sm font-semibold text-navy">
                          <span className="w-4 h-4 rounded-full border border-gray-300 flex-shrink-0" style={{ backgroundColor: CUSTOM_CLICKER_COLORS.find((col) => col.name === c.color2)?.hex ?? '#ccc' }} />
                          {c.color2}
                        </span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Payment history */}
        {events.length > 0 && (
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-black text-navy">Payment History</h2>
              <div className="flex items-center gap-4">
                {order.status === 'shipped' && !events.some((e) => e.type === 'postage_cost') && (
                  <PostageEntryButton orderId={order.id} defaultCarrier={order.shipping_carrier} />
                )}
                {order.stripe_payment_intent_id && !events.some((e) => e.type === 'stripe_fee') && (
                  <FetchStripeFeeButton orderId={order.id} />
                )}
              </div>
            </div>
            <div className="space-y-3">
              {events.map((e) => {
                const meta = eventLabel[e.type] ?? { label: e.type, color: 'text-navy' }
                const isCost = e.type === 'refund_issued' || e.type === 'stripe_fee' || e.type === 'postage_cost'
                const sign = isCost ? '−' : '+'
                const dotColor = e.type === 'stripe_fee' || e.type === 'postage_cost' ? 'bg-orange-400' : isCost ? 'bg-red-400' : 'bg-green-500'
                return (
                  <div key={e.id} className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className={`w-2 h-2 rounded-full mt-1.5 flex-shrink-0 ${dotColor}`} />
                      <div>
                        <p className={`text-sm font-semibold ${meta.color}`}>{meta.label}</p>
                        {e.note && <p className="text-xs text-navy/50">{e.note}</p>}
                        {e.stripe_id && (
                          <p className="text-xs text-navy/40 font-mono">{e.stripe_id}</p>
                        )}
                      </div>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <div className="flex items-center gap-2 justify-end">
                        <p className={`text-sm font-bold ${e.type === 'stripe_fee' || e.type === 'postage_cost' ? 'text-orange-500' : isCost ? 'text-red-500' : 'text-green-600'}`}>
                          {sign}${e.amount.toFixed(2)}
                        </p>
                        {e.type === 'postage_cost' && (
                          <PostageEntryButton orderId={order.id} event={e} />
                        )}
                      </div>
                      <p className="text-xs text-navy/40">
                        {new Date(e.created_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
                      </p>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {order.status === 'pending' && (
          <div className="space-y-3">
            <MarkPaidButton orderId={order.id} />
            <FulfillButton orderId={order.id} />
          </div>
        )}
        {order.status === 'paid' && (
          <div className="flex gap-3 flex-wrap">
            <FulfillButton orderId={order.id} />
            {order.fulfillment_type === 'shipping' && <ShipButton orderId={order.id} />}
            {order.fulfillment_type === 'pickup' && <OutForDeliveryButton orderId={order.id} />}
          </div>
        )}

        {order.fulfilled_at && (
          <p className="text-sm text-green-600 font-semibold">
            ✓ Fulfilled on {new Date(order.fulfilled_at).toLocaleString('en-US')}
          </p>
        )}
        {order.shipped_at && (
          <div className="text-sm text-green-600 font-semibold space-y-1">
            <p>✓ Shipped on {new Date(order.shipped_at).toLocaleString('en-US')}</p>
            {order.tracking_number && (
              <div className="flex items-center gap-3">
                <span className="font-mono text-navy/60 font-normal">{order.shipping_carrier ?? 'USPS'}: {order.tracking_number}</span>
                <Link
                  href={trackingUrl(order.shipping_carrier ?? 'USPS', order.tracking_number)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-purple font-bold hover:underline text-xs"
                >
                  Track →
                </Link>
              </div>
            )}
          </div>
        )}

        {canRefund && (
          <RefundPanel
            orderId={order.id}
            maxAmount={order.total}
            alreadyRefunded={totalRefunded}
            legacyAccount={legacyStripeAccount}
            paymentIntentId={order.stripe_payment_intent_id}
          />
        )}

        <div className="pt-4 border-t border-gray-100">
          <DeleteOrderButton
            orderId={order.id}
            customerName={order.customer_name}
            isStripePayment={!!order.stripe_payment_intent_id}
          />
        </div>
      </div>
    </div>
  )
}
