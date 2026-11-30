import { CheckCircle2, Clock, Flame, Receipt, ShieldAlert, Utensils, XCircle } from 'lucide-react';
import {
  BillRequestStatus,
  BillStatus,
  OrderStatus,
  PaymentStatus,
  TableSessionStatus,
} from '../../shared/types';

type Tone = 'neutral' | 'amber' | 'orange' | 'green' | 'red' | 'slate';

const TONE_CLASSES: Record<Tone, string> = {
  neutral: 'bg-stone-100 text-stone-800 border-stone-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  orange: 'bg-orange-50 text-[#9A3412] border-orange-200',
  green: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  red: 'bg-red-50 text-red-800 border-red-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
};

export function StatusBadge({
  status,
}: {
  status:
    | OrderStatus
    | TableSessionStatus
    | BillRequestStatus
    | BillStatus
    | PaymentStatus
    | string;
}) {
  let tone: Tone = 'neutral';
  let label = status.replace(/_/g, ' ');
  let Icon = Clock;

  switch (status) {
    case OrderStatus.NEW:
    case BillRequestStatus.REQUESTED:
      tone = 'orange';
      Icon = Clock;
      label = status === OrderStatus.NEW ? 'New' : 'Bill Requested';
      break;
    case OrderStatus.ACCEPTED:
    case BillRequestStatus.ACCEPTED:
    case BillRequestStatus.IN_PROGRESS:
    case TableSessionStatus.BILL_ASSIGNED:
      tone = 'amber';
      Icon = Utensils;
      break;
    case OrderStatus.PREPARING:
      tone = 'amber';
      Icon = Flame;
      label = 'Preparing';
      break;
    case OrderStatus.READY:
      tone = 'green';
      Icon = CheckCircle2;
      label = 'Ready';
      break;
    case OrderStatus.SERVED:
    case OrderStatus.COMPLETED:
    case BillStatus.PAID:
    case PaymentStatus.SUCCEEDED:
    case PaymentStatus.CASH_RECORDED:
    case TableSessionStatus.CLOSED:
      tone = 'green';
      Icon = CheckCircle2;
      break;
    case TableSessionStatus.OPEN:
      tone = 'neutral';
      Icon = Utensils;
      label = 'Open Table';
      break;
    case TableSessionStatus.BILL_REQUESTED:
      tone = 'orange';
      Icon = Receipt;
      label = 'Bill Requested';
      break;
    case TableSessionStatus.BILL_ISSUED:
    case BillStatus.ISSUED:
    case PaymentStatus.PENDING:
      tone = 'amber';
      Icon = Receipt;
      break;
    case TableSessionStatus.PAID_AWAITING_CLOSE:
      tone = 'green';
      Icon = CheckCircle2;
      label = 'Paid · Awaiting Close';
      break;
    case OrderStatus.CANCELLED:
    case OrderStatus.VOIDED:
    case BillStatus.VOID:
    case BillStatus.CANCELLED:
    case PaymentStatus.FAILED:
    case PaymentStatus.EXPIRED:
    case TableSessionStatus.VOIDED:
      tone = 'red';
      Icon = XCircle;
      break;
    case BillStatus.REFUNDED:
    case PaymentStatus.REFUNDED:
    case PaymentStatus.REFUND_PENDING:
      tone = 'slate';
      Icon = ShieldAlert;
      break;
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
