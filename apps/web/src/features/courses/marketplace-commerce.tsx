import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { message } from "../../App";
import { useCartQuery, useCouponQuoteMutation, useCreateCheckoutOrderMutation, usePurchaseHistoryQuery, useRemoveCartItemMutation, useRequestRefundMutation, useVerifyCheckoutMutation } from "../../services/api";

type RazorpayResult = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayOptions = { key: string; order_id: string; amount: number; currency: string; name: string; description: string; handler: (result: RazorpayResult) => void; modal: { ondismiss: () => void } };
declare global { interface Window { Razorpay?: new (options: RazorpayOptions) => { open: () => void } } }

export function CartPage() {
  const { data, isLoading, isError } = useCartQuery(); const [remove] = useRemoveCartItemMutation(); const [checkout, result] = useCreateCheckoutOrderMutation(); const [quote, quoteResult] = useCouponQuoteMutation(); const [verify] = useVerifyCheckoutMutation(); const [error, setError] = useState(""); const [coupon, setCoupon] = useState(""); const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID()); const navigate = useNavigate();
  useEffect(() => { setIdempotencyKey(crypto.randomUUID()); }, [coupon]);
  const startCheckout = async () => {
    setError("");
    try {
      const response = (await checkout({ idempotencyKey, ...(coupon.trim() ? { couponCode: coupon.trim() } : {}) }).unwrap()).data;
      if (!response.checkout) { navigate(response.freeEnrollmentIds.length ? "/learn" : "/purchases"); return; }
      const script = document.createElement("script"); script.src = "https://checkout.razorpay.com/v1/checkout.js"; script.async = true;
      script.onerror = () => setError("The secure payment window could not load. Retry checkout.");
      script.onload = () => {
        if (!window.Razorpay) { setError("The payment provider is unavailable. Retry checkout."); return; }
        const widget = new window.Razorpay({ key: response.checkout!.keyId, order_id: response.checkout!.orderId, amount: response.checkout!.amountPaise, currency: response.checkout!.currency, name: "LearnSphere", description: "Course purchase", handler: async (payment) => {
          try { await verify({ providerOrderId: payment.razorpay_order_id, providerPaymentId: payment.razorpay_payment_id, signature: payment.razorpay_signature }).unwrap(); navigate("/purchases"); }
          catch (caught) { setError(`${message(caught)} Your payment is not confirmed until the provider verifies it; check purchase history before retrying.`); }
        }, modal: { ondismiss: () => setError("Checkout was closed. Your order remains pending; you can safely retry from the cart.") } }); widget.open();
      };
      document.head.appendChild(script);
    } catch (caught) { setError(message(caught)); }
  };
  return <main className="page-wrap"><div className="eyebrow">YOUR SELECTION</div><h1>Shopping cart</h1>{isLoading ? <div className="center-state">Loading cart…</div> : isError ? <div className="notice">Sign in to view and check out your cart. <Link to="/login">Sign in</Link></div> : !data?.data.items.length ? <div className="empty-state"><h2>Your cart is empty</h2><Link className="button primary" to="/courses">Browse courses</Link></div> : <section className="prose-panel">{data.data.items.map((item) => <div className="cart-row" key={item.courseId}><Link to={`/courses/${item.courseId}`}>{item.title}</Link><span>₹{(item.currentPricePaise / 100).toFixed(2)}</span><button className="button secondary" onClick={() => void remove(item.courseId)}>Remove</button></div>)}<label>Coupon code<input value={coupon} onChange={(event) => setCoupon(event.target.value)} maxLength={40} /></label><button className="button secondary" disabled={!coupon.trim() || quoteResult.isLoading} onClick={() => void quote({ code: coupon.trim() })}>{quoteResult.isLoading ? "Checking…" : "Apply coupon"}</button>{quoteResult.data && <p className="cart-total">Coupon total <strong>₹{(quoteResult.data.data.totalPaise / 100).toFixed(2)} · saved ₹{(quoteResult.data.data.discountPaise / 100).toFixed(2)}</strong></p>}{quoteResult.isError && <p className="inline-error">{message(quoteResult.error)}</p>}<p className="cart-total">Total before coupon <strong>₹{(data.data.subtotalPaise / 100).toFixed(2)}</strong></p><button className="button primary" disabled={result.isLoading} onClick={() => void startCheckout()}>{result.isLoading ? "Preparing secure checkout…" : "Continue to secure checkout"}</button>{error && <p className="notice error" role="alert">{error}</p>}</section>}</main>;
}

export function PurchasesPage() {
  const { data, isLoading, isError } = usePurchaseHistoryQuery(); const [refund, refundResult] = useRequestRefundMutation();
  return <main className="page-wrap"><div className="eyebrow">YOUR ACCOUNT</div><h1>Purchase history</h1>{isLoading ? <div className="center-state">Loading purchases…</div> : isError ? <div className="notice">Sign in to view purchases. <Link to="/login">Sign in</Link></div> : !data?.data.length ? <div className="empty-state"><h2>No purchases yet</h2><Link className="button primary" to="/courses">Explore courses</Link></div> : <div className="prose-panel">{data.data.map((order: any) => <article className="purchase-row" key={order.id}><div className="cart-row"><div><strong>{order.orderNumber}</strong><small>{order.items.map((item: any) => item.title).join(", ")}</small></div><span>₹{(order.totalPaise / 100).toFixed(2)} · {order.status}</span>{order.status === "PAID" || order.status === "PARTIALLY_REFUNDED" || order.status === "REFUNDED" ? <a className="button secondary" href={`${import.meta.env.VITE_API_BASE_URL ?? "http://localhost:4000/api/v1"}/purchases/${encodeURIComponent(order.orderNumber)}/receipt.pdf`} target="_blank" rel="noreferrer">Download receipt</a> : null}</div>{order.status === "PAID" && <form className="refund-form" onSubmit={(event) => { event.preventDefault(); const reason = String(new FormData(event.currentTarget).get("reason") ?? ""); void refund({ orderId: order.id, reason }).unwrap().catch(() => undefined); }}><label>Request a refund<textarea name="reason" minLength={5} maxLength={1000} required placeholder="Tell us why you are requesting a refund" /></label><button className="button secondary" disabled={refundResult.isLoading}>Submit request</button>{refundResult.isError && <small className="inline-error">{message(refundResult.error)}</small>}</form>}</article>)}</div>}</main>;
}
