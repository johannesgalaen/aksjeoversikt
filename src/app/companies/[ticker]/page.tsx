import React, { Suspense } from "react";
import { PageContainer } from "@/components/shell";
import { CardSkeleton } from "@/components/ui";
import { CompanyRoomClient } from "@/components/company/CompanyRoomClient";

interface CompanyRouteProps {
  params: Promise<{ ticker: string }>;
}

export default async function CompanyRoomPage({ params }: CompanyRouteProps) {
  const { ticker } = await params;
  const decodedTicker = decodeURIComponent(ticker);

  return (
    <Suspense
      fallback={
        <PageContainer>
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-5 space-y-4">
              <CardSkeleton rows={6} />
              <CardSkeleton rows={6} />
            </div>
            <div className="xl:col-span-7">
              <CardSkeleton rows={10} />
            </div>
          </div>
        </PageContainer>
      }
    >
      <CompanyRoomClient ticker={decodedTicker} />
    </Suspense>
  );
}
