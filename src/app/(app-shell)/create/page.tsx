import { EnrollmentGate } from "@/components/profile/enrollment-gate";
import { getAppDataSource } from "@/lib/app-config";
import { CreateListingForm } from "@/components/create/create-listing-form";

export default async function CreatePage() {
  const dataSource = getAppDataSource();

  return <EnrollmentGate><CreateListingForm dataSource={dataSource} /></EnrollmentGate>;
}
