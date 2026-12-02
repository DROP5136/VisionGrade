import StatusBadge from '../common/StatusBadge';

export default function LowConfidenceFlag({ confidence }) {
  if (confidence >= 90) {
    return <StatusBadge tone="success">Ready to review</StatusBadge>;
  }
  if (confidence >= 70) {
    return <StatusBadge tone="warning">Review suggested</StatusBadge>;
  }
  return <StatusBadge tone="danger">Needs review</StatusBadge>;
}
