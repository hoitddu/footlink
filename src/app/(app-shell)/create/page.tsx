import { ScreenHeader } from "@/components/app/screen-header";
import { EnrollmentGate } from "@/components/profile/enrollment-gate";
import { getAppDataSource } from "@/lib/app-config";
import { CreateListingForm } from "@/components/create/create-listing-form";

export default async function CreatePage({ searchParams }: {
  searchParams: Promise<{ edit?: string | string[]; copy?: string | string[] }>;
}) {
  const { edit, copy } = await searchParams;
  const id = typeof edit === "string" ? edit : typeof copy === "string" ? copy : undefined;
  const editing = Boolean(id && id === edit);
  const dataSource = getAppDataSource();

  return (
    <>
      <ScreenHeader href="/home" ariaLabel="홈으로 돌아가기" />
      <EnrollmentGate><CreateListingForm key={(editing ? "edit" : "copy") + id} dataSource={dataSource} sourceId={id} editing={editing} /></EnrollmentGate>
    </>
  );
}
