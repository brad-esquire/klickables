'use client'

import { useState, useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { loadStripe } from '@stripe/stripe-js'
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js'
import { useCartStore, useCartHydrated } from '@/store/cartStore'
import Button from '@/components/ui/Button'
import { MapPin, Truck } from 'lucide-react'
import { trackBeginCheckout } from '@/lib/analytics'

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!)

interface PendingPurchase {
  value: number
  shipping: number
  discount: number
  coupon: string
  items: Array<{ item_id: string; item_name: string; item_variant?: string; price: number; quantity: number }>
}

function PaymentForm({ clientSecret, purchase }: { clientSecret: string; purchase: PendingPurchase }) {
  const stripe = useStripe()
  const elements = useElements()
  const [paying, setPaying] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!stripe || !elements) return
    setPaying(true)
    setError('')

    // Stash a snapshot for the success page's GA purchase event. The cart is
    // cleared on success so this is the easiest way to give that page the
    // pre-payment totals and item list without an extra round-trip.
    try {
      sessionStorage.setItem('klickables.pendingPurchase', JSON.stringify(purchase))
    } catch {}

    const { error: stripeError } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: `${window.location.origin}/checkout/success` },
    })

    if (stripeError) {
      setError(stripeError.message ?? 'Payment failed. Please try again.')
      setPaying(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <PaymentElement />
      {error && <p className="text-red-500 text-sm">{error}</p>}
      <Button type="submit" size="lg" disabled={!stripe || paying} className="w-full">
        {paying ? 'Processing...' : 'Pay Now'}
      </Button>
    </form>
  )
}

export default function CheckoutForm() {
  const { items } = useCartStore()
  const hydrated = useCartHydrated()
  const subtotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0)
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0)
  const searchParams = useSearchParams()
  const discountCode = searchParams.get('discount') ?? ''

  const [fulfillmentType, setFulfillmentType] = useState<'shipping' | 'pickup'>(
    searchParams.get('fulfillment') === 'pickup' ? 'pickup' : 'shipping'
  )
  const [pickupLocations, setPickupLocations] = useState<string[]>([])
  const [pickupLocation, setPickupLocation] = useState('')
  // Local pickup can still be a home drop-off; only then do we collect an address.
  const [homeDropoff, setHomeDropoff] = useState(false)
  const needsAddress = fulfillmentType === 'shipping' || homeDropoff

  useEffect(() => {
    fetch('/api/pickup-locations')
      .then((r) => r.json())
      .then((d) => {
        setPickupLocations(d.locations ?? [])
        if (d.locations?.length) setPickupLocation(d.locations[0])
      })
  }, [])
  const [form, setForm] = useState({ name: '', email: '', line1: '', line2: '', city: '', state: '', postal_code: '', country: 'US' })
  const [step, setStep] = useState<'details' | 'payment'>('details')
  const [clientSecret, setClientSecret] = useState('')
  const [shipping, setShipping] = useState(0)
  const [discount, setDiscount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (fulfillmentType === 'pickup') { setShipping(0); return }
    fetch(`/api/shipping-cost?subtotal=${subtotal}`)
      .then((r) => r.json())
      .then((d) => setShipping(d.cost))
  }, [subtotal, fulfillmentType])

  // Show the cart's discount in the summary right away — previously it only
  // appeared after Continue to Payment returned from /api/checkout.
  useEffect(() => {
    if (!hydrated || !discountCode) return
    fetch(`/api/validate-discount?code=${encodeURIComponent(discountCode)}&subtotal=${subtotal}`)
      .then((r) => r.json())
      .then((d) => setDiscount(d.error ? 0 : d.amount ?? 0))
      .catch(() => setDiscount(0))
  }, [hydrated, discountCode, subtotal])

  // Fire begin_checkout once hydrated, when the user actually has a cart to check out with.
  useEffect(() => {
    if (!hydrated || items.length === 0) return
    trackBeginCheckout(
      items.map((i) => ({
        item_id: i.variantId,
        item_name: i.productName,
        item_variant: i.variantLabel,
        price: i.price,
        quantity: i.quantity,
      })),
      subtotal,
    )
    // Only on hydration, not every cart-state recomputation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated])

  async function proceedToPayment(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items,
          discountCode,
          customerName: form.name,
          email: form.email,
          fulfillmentType,
          pickupLocation: fulfillmentType === 'pickup' ? pickupLocation : undefined,
          // Pickup orders only carry an address when the customer asked for a home drop-off.
          shippingAddress: needsAddress ? form : undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not create payment')
      setClientSecret(data.clientSecret)
      setDiscount(data.discountAmount ?? 0)
      setShipping(data.shippingCost ?? 0)
      setStep('payment')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setLoading(false)
    }
  }

  if (!hydrated) return null
  if (itemCount === 0) {
    return <p className="text-navy/60">Your cart is empty. <a href="/shop" className="text-purple underline">Go shopping!</a></p>
  }

  const total = subtotal - discount + shipping

  return (
    <div className="grid md:grid-cols-2 gap-12">
      {/* Order summary */}
      <div className="order-2 md:order-1">
        <h2 className="font-black text-navy text-lg mb-4">Order Summary</h2>
        <div className="space-y-2 bg-cream rounded-2xl p-5 text-sm">
          {items.map((item, index) => (
            <div key={index} className="flex justify-between">
              <span className="text-navy">
                {item.productName} {item.variantLabel ? `(${item.variantLabel})` : ''} × {item.quantity}
                {item.personalization && <span className="text-navy/60"> — “{item.personalization}”</span>}
              </span>
              <span className="font-semibold">${(item.price * item.quantity).toFixed(2)}</span>
            </div>
          ))}
          <div className="border-t pt-2 space-y-1">
            <div className="flex justify-between"><span className="text-navy/70">Subtotal</span><span>${subtotal.toFixed(2)}</span></div>
            {discount > 0 && <div className="flex justify-between text-green-600"><span>Discount{discountCode ? ` (${discountCode.toUpperCase()})` : ''}</span><span>−${discount.toFixed(2)}</span></div>}
            {fulfillmentType === 'shipping' && (
              <div className="flex justify-between"><span className="text-navy/70">Shipping</span><span>{shipping === 0 ? 'FREE' : `$${shipping.toFixed(2)}`}</span></div>
            )}
            {fulfillmentType === 'pickup' && (
              <div className="flex justify-between text-purple"><span>Pickup</span><span>FREE</span></div>
            )}
            <div className="flex justify-between font-black text-base border-t pt-1"><span>Total</span><span className="text-pink">${total.toFixed(2)}</span></div>
          </div>
        </div>
      </div>

      {/* Form */}
      <div className="order-1 md:order-2">
        {step === 'details' ? (
          <form onSubmit={proceedToPayment} className="space-y-4">
            <h2 className="font-black text-navy text-lg mb-2">Your Details</h2>
            <Input label="Full Name" value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} required />
            <Input label="Email" type="email" value={form.email} onChange={(v) => setForm((f) => ({ ...f, email: v }))} required />

            {/* Fulfillment toggle */}
            <div>
              <label className="block text-sm font-bold text-navy mb-2">Fulfillment</label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setFulfillmentType('shipping')}
                  className={`flex items-center gap-2 border-2 rounded-xl px-4 py-3 text-sm font-semibold transition-colors ${
                    fulfillmentType === 'shipping' ? 'border-purple text-purple bg-purple/5' : 'border-gray-200 text-navy/60 hover:border-gray-300'
                  }`}
                >
                  <Truck size={16} /> Ship to me
                </button>
                <button
                  type="button"
                  onClick={() => setFulfillmentType('pickup')}
                  className={`flex items-center gap-2 border-2 rounded-xl px-4 py-3 text-sm font-semibold transition-colors ${
                    fulfillmentType === 'pickup' ? 'border-purple text-purple bg-purple/5' : 'border-gray-200 text-navy/60 hover:border-gray-300'
                  }`}
                >
                  <MapPin size={16} /> Pick up (free)
                </button>
              </div>
            </div>

            {fulfillmentType === 'pickup' && (
              <div>
                <label className="block text-sm font-bold text-navy mb-2">Pickup location</label>
                <div className="space-y-2">
                  {pickupLocations.map((loc) => (
                    <label key={loc} className={`flex items-center gap-3 border-2 rounded-xl px-4 py-3 cursor-pointer transition-colors ${
                      pickupLocation === loc ? 'border-purple bg-purple/5' : 'border-gray-200 hover:border-gray-300'
                    }`}>
                      <input
                        type="radio"
                        name="pickupLocation"
                        value={loc}
                        checked={pickupLocation === loc}
                        onChange={() => setPickupLocation(loc)}
                        className="accent-purple"
                      />
                      <span className="font-semibold text-navy text-sm">{loc}</span>
                    </label>
                  ))}
                </div>
                <p className="text-xs text-navy/50 mt-2">We'll contact you when your order is ready for pickup.</p>

                <label className={`mt-3 flex items-start gap-3 border-2 rounded-xl px-4 py-3 cursor-pointer transition-colors ${
                  homeDropoff ? 'border-purple bg-purple/5' : 'border-gray-200 hover:border-gray-300'
                }`}>
                  <input
                    type="checkbox"
                    checked={homeDropoff}
                    onChange={(e) => setHomeDropoff(e.target.checked)}
                    className="accent-purple mt-1"
                  />
                  <span className="text-sm">
                    <span className="block font-semibold text-navy">Please drop it off at my home</span>
                    <span className="block text-xs text-navy/60">
                      Leave unticked if you&apos;ll collect it in person — at school, practice, or from one of us.
                    </span>
                  </span>
                </label>
              </div>
            )}

            {needsAddress && (
              <>
                <h2 className="font-black text-navy text-lg mt-4 mb-2">
                  {fulfillmentType === 'pickup' ? 'Drop-off Address' : 'Shipping Address'}
                </h2>
                <Input label="Address line 1" value={form.line1} onChange={(v) => setForm((f) => ({ ...f, line1: v }))} required />
                <Input label="Address line 2 (optional)" value={form.line2} onChange={(v) => setForm((f) => ({ ...f, line2: v }))} />
                <div className="grid grid-cols-2 gap-3">
                  <Input label="City" value={form.city} onChange={(v) => setForm((f) => ({ ...f, city: v }))} required />
                  <Input label="State" value={form.state} onChange={(v) => setForm((f) => ({ ...f, state: v }))} required />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Input label="Zip code" value={form.postal_code} onChange={(v) => setForm((f) => ({ ...f, postal_code: v }))} required />
                  <Input label="Country" value={form.country} onChange={(v) => setForm((f) => ({ ...f, country: v }))} required />
                </div>
              </>
            )}

            {error && <p className="text-red-500 text-sm">{error}</p>}
            <Button type="submit" size="lg" disabled={loading} className="w-full">
              {loading ? 'Processing...' : 'Continue to Payment'}
            </Button>
          </form>
        ) : clientSecret ? (
          <Elements stripe={stripePromise} options={{ clientSecret, appearance: { theme: 'stripe' } }}>
            <PaymentForm
              clientSecret={clientSecret}
              purchase={{
                value: total,
                shipping,
                discount,
                coupon: discountCode,
                items: items.map((i) => ({
                  item_id: i.variantId,
                  item_name: i.productName,
                  item_variant: i.variantLabel,
                  price: i.price,
                  quantity: i.quantity,
                })),
              }}
            />
          </Elements>
        ) : null}
      </div>
    </div>
  )
}

function Input({ label, value, onChange, type = 'text', required = false }: {
  label: string; value: string; onChange: (v: string) => void; type?: string; required?: boolean
}) {
  return (
    <div>
      <label className="block text-sm font-bold text-navy mb-1">{label}</label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        className="w-full border-2 border-gray-200 rounded-xl px-4 py-2.5 focus:outline-none focus:border-purple transition-colors"
      />
    </div>
  )
}
