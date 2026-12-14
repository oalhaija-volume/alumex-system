import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/adminServer";
import { RegistrationShell } from "@/components/intake/RegistrationShell";
import { InitialMeasurements } from "@/components/measurements/InitialMeasurements";
export default async function InitialMeasurementsPage({params}:{params:Promise<{projectId:string}>}) {
  const auth = await requireRole(["Admin", "Sales Director", "CEO", "Company Owner", "Indoor Sales", "Sales Manager", "Outdoor Sales"]);
  if (!auth.ok) redirect("/unauthorized");
  const {projectId} = await params;
  const branch=auth.profile?.branch;
  return <RegistrationShell role={auth.role} mobileOutdoor={auth.mobileOutdoor}><InitialMeasurements projectId={projectId} role={auth.role} actor={{id:auth.user.id,role:auth.role,name:auth.profile?.full_name??auth.profile?.username??'Employee',branch:branch==='Karkh'||branch==='Rasafa'||branch==='Najaf'?branch:null,indoorOwnKarkhProjects:auth.profile?.indoor_own_karkh_projects===true,outdoorTeamMemberIds:auth.outdoorTeamMemberIds}} /></RegistrationShell>;
}
