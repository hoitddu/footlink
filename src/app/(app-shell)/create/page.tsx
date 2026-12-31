import { ScreenHeader } from "@/components/app/screen-header";
import { EnrollmentGate } from "@/components/profile/enrollment-gate";
import { getAppDataSource } from "@/lib/app-config";
import { CreateListingForm } from "@/components/create/create-listing-form";

export default async function CreatePage() {
  const dataSource = getAppDataSource();

  return (
    <>
      <ScreenHeader href="/home" ariaLabel="홈으로 돌아가기" />
      <EnrollmentGate><CreateListingForm dataSource={dataSource} /></EnrollmentGate>
    </>
  );
}
