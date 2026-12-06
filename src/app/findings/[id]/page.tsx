import { FindingDetail } from "@/components/finding-detail";

export default async function FindingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <FindingDetail findingId={id} />;
}
