import Link from "next/link";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Users, AlertTriangle, GraduationCap, FileCheck2, School, Hash, Camera, Mail, MessageSquare } from "lucide-react";
import { db } from "@/db/db";
import { students } from "@/db/schema";
import { count, eq } from "drizzle-orm";
import { getRegistrarAdmissionOverview } from "@/actions/registrar-admission";
import { RegistrarAdmissionControl } from "@/components/registrar/RegistrarAdmissionControl";

export const dynamic = "force-dynamic";

export default async function RegistrarDashboardPage() {
    let totalStudents = 0;
    let admissionOverview: Awaited<ReturnType<typeof getRegistrarAdmissionOverview>> | null = null;
    
    try {
        const studentCountData = await db.select({ value: count() }).from(students);
        totalStudents = studentCountData[0].value;
    } catch (e) {
        console.error("Registrar Dashboard Stats Error:", e);
    }

    try {
        admissionOverview = await getRegistrarAdmissionOverview();
    } catch (e) {
        console.error("Registrar Admission Overview Error:", e);
    }

    // Mock stats for modules that will be built in the next phases
    const pendingClearances = 0; 
    const activeConductCases = 0; 

    return (
        <div className="p-6 max-w-7xl mx-auto space-y-6">
            <div className="flex justify-between items-center">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight text-slate-900">Office of the Registrar</h1>
                    <p className="text-slate-500 mt-1">
                        Central academic governance, clearances, and records management.
                    </p>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <Link href="/admin/students" className="group">
                    <Card className="border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl hover:-translate-y-0.5 transition-all duration-300 cursor-pointer">
                        <CardHeader className="flex flex-row items-center justify-between pb-2 bg-slate-50/50 border-b border-slate-100 p-6">
                            <CardTitle className="text-sm font-medium text-slate-600">Total Enrolled</CardTitle>
                            <Users className="h-5 w-5 text-blue-600 group-hover:scale-110 transition-transform" />
                        </CardHeader>
                        <CardContent className="p-6">
                            <div className="text-2xl font-bold text-slate-900">{totalStudents.toLocaleString()}</div>
                            <p className="text-xs text-indigo-600 font-bold mt-1 flex items-center gap-1">Manage Students &rarr;</p>
                        </CardContent>
                    </Card>
                </Link>

                <Card className="border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl transition-all duration-300">
                    <CardHeader className="flex flex-row items-center justify-between pb-2 bg-slate-50/50 border-b border-slate-100 p-6">
                        <CardTitle className="text-sm font-medium text-slate-600">Pending Clearances</CardTitle>
                        <FileCheck2 className="h-5 w-5 text-amber-600" />
                    </CardHeader>
                    <CardContent className="p-6">
                        <div className="text-2xl font-bold text-slate-900">{pendingClearances}</div>
                        <p className="text-xs text-slate-500 mt-1">Graduation audit queue</p>
                    </CardContent>
                </Card>

                <Card className="border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl transition-all duration-300">
                    <CardHeader className="flex flex-row items-center justify-between pb-2 bg-slate-50/50 border-b border-slate-100 p-6">
                        <CardTitle className="text-sm font-medium text-slate-600">Active Disciplinary</CardTitle>
                        <AlertTriangle className="h-5 w-5 text-red-600" />
                    </CardHeader>
                    <CardContent className="p-6">
                        <div className="text-2xl font-bold text-slate-900">{activeConductCases}</div>
                        <p className="text-xs text-slate-500 mt-1">Pending Senate review</p>
                    </CardContent>
                </Card>
                
                <Card className="border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl transition-all duration-300">
                    <CardHeader className="flex flex-row items-center justify-between pb-2 bg-slate-50/50 border-b border-slate-100 p-6">
                        <CardTitle className="text-sm font-medium text-slate-600">Alumni Registry</CardTitle>
                        <GraduationCap className="h-5 w-5 text-emerald-600" />
                    </CardHeader>
                    <CardContent className="p-6">
                        <div className="text-2xl font-bold text-slate-900">0</div>
                        <p className="text-xs text-slate-500 mt-1">Graduated students</p>
                    </CardContent>
                </Card>
            </div>

            {admissionOverview && (
                <RegistrarAdmissionControl
                    initialPortalStatus={admissionOverview.portalStatus}
                    initialTemplates={admissionOverview.templates}
                />
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-4">
                <Link href="/admin/students" className="group">
                    <Card className="h-full transition-all duration-200 border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl hover:border-indigo-200 transition-all duration-300">
                        <CardContent className="p-6 flex flex-col items-center text-center space-y-4">
                            <div className="p-4 rounded-full bg-blue-100 text-blue-600 group-hover:scale-110 transition-transform">
                                <Users className="h-8 w-8" />
                            </div>
                            <div>
                                <h3 className="font-semibold text-lg text-slate-900">Student Management</h3>
                                <p className="text-sm text-slate-500 mt-2">Browse student directory, filter by levels/graduants, correct placements, and manage academic standing.</p>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/registrar/matriculation" className="group">
                    <Card className="h-full transition-all duration-200 hover: hover:-300 border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl transition-all duration-300">
                        <CardContent className="p-6 flex flex-col items-center text-center space-y-4">
                            <div className="p-4 rounded-full bg-indigo-100 text-indigo-600 group-hover:scale-110 transition-transform">
                                <Hash className="h-8 w-8" />
                            </div>
                            <div>
                                <h3 className="font-semibold text-lg text-slate-900">Matriculation Numbers</h3>
                                <p className="text-sm text-slate-500 mt-2">Assign, change, and manage student matriculation numbers with full audit trail.</p>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/registrar/id-cards" className="group">
                    <Card className="h-full transition-all duration-200 hover: hover:-300 border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl transition-all duration-300">
                        <CardContent className="p-6 flex flex-col items-center text-center space-y-4">
                            <div className="p-4 rounded-full bg-cyan-100 text-cyan-600 group-hover:scale-110 transition-transform">
                                <Camera className="h-8 w-8" />
                            </div>
                            <div>
                                <h3 className="font-semibold text-lg text-slate-900">ID Card Assets</h3>
                                <p className="text-sm text-slate-500 mt-2">Download student photographs, signatures, and application forms for ID card production.</p>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/registrar/clearance" className="group">
                    <Card className="h-full transition-all duration-200 hover: hover:-300 border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl transition-all duration-300">
                        <CardContent className="p-6 flex flex-col items-center text-center space-y-4">
                            <div className="p-4 rounded-full bg-blue-100 text-blue-600 group-hover:scale-110 transition-transform">
                                <FileCheck2 className="h-8 w-8" />
                            </div>
                            <div>
                                <h3 className="font-semibold text-lg text-slate-900">Graduation & Clearance</h3>
                                <p className="text-sm text-slate-500 mt-2">Manage final degree audits and multi-department graduation clearances.</p>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/registrar/conduct" className="group">
                    <Card className="h-full transition-all duration-200 hover: hover:-300 border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl transition-all duration-300">
                        <CardContent className="p-6 flex flex-col items-center text-center space-y-4">
                            <div className="p-4 rounded-full bg-red-100 text-red-600 group-hover:scale-110 transition-transform">
                                <AlertTriangle className="h-8 w-8" />
                            </div>
                            <div>
                                <h3 className="font-semibold text-lg text-slate-900">Senate & Conduct</h3>
                                <p className="text-sm text-slate-500 mt-2">Log student infractions and enforce Senate sanctions globally.</p>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/registrar/alumni" className="group">
                    <Card className="h-full transition-all duration-200 hover: hover:-300 border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl transition-all duration-300">
                        <CardContent className="p-6 flex flex-col items-center text-center space-y-4">
                            <div className="p-4 rounded-full bg-emerald-100 text-emerald-600 group-hover:scale-110 transition-transform">
                                <GraduationCap className="h-8 w-8" />
                            </div>
                            <div>
                                <h3 className="font-semibold text-lg text-slate-900">Alumni Transition</h3>
                                <p className="text-sm text-slate-500 mt-2">Migrate cleared students to the alumni registry and issue certificates.</p>
                            </div>
                        </CardContent>
                    </Card>
                </Link>
                
                <Link href="/admin/exams-records" className="group">
                    <Card className="h-full transition-all duration-200 hover: hover:-300 border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl transition-all duration-300">
                        <CardContent className="p-6 flex flex-col items-center text-center space-y-4">
                            <div className="p-4 rounded-full bg-purple-100 text-purple-600 group-hover:scale-110 transition-transform">
                                <School className="h-8 w-8" />
                            </div>
                            <div>
                                <h3 className="font-semibold text-lg text-slate-900">Exams & Records</h3>
                                <p className="text-sm text-slate-500 mt-2">Access the Exams & Records module to manage transcripts and results.</p>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/registrar/automated-messages" className="group">
                    <Card className="h-full transition-all duration-200 hover: hover:-300 border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl transition-all duration-300">
                        <CardContent className="p-6 flex flex-col items-center text-center space-y-4">
                            <div className="p-4 rounded-full bg-orange-100 text-orange-600 group-hover:scale-110 transition-transform">
                                <MessageSquare className="h-8 w-8" />
                            </div>
                            <div>
                                <h3 className="font-semibold text-lg text-slate-900">Automated Messages</h3>
                                <p className="text-sm text-slate-500 mt-2">Dispatch and schedule broadcast notifications or emails to students.</p>
                            </div>
                        </CardContent>
                    </Card>
                </Link>

                <Link href="/admin/communications/broadcasts" className="group">
                    <Card className="h-full transition-all duration-200 hover: hover:-300 border-none shadow-xl rounded-[2rem] bg-white group overflow-hidden hover:shadow-2xl transition-all duration-300">
                        <CardContent className="p-6 flex flex-col items-center text-center space-y-4">
                            <div className="p-4 rounded-full bg-sky-100 text-sky-600 group-hover:scale-110 transition-transform">
                                <Mail className="h-8 w-8" />
                            </div>
                            <div>
                                <h3 className="font-semibold text-lg text-slate-900">Bulk Messages</h3>
                                <p className="text-sm text-slate-500 mt-2">Message applicants by criteria (e.g. absent at entrance exam) or students by level, department or programme.</p>
                            </div>
                        </CardContent>
                    </Card>
                </Link>
            </div>
        </div>
    );
}
