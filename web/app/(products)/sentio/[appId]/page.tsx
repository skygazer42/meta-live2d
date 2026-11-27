import App from "../app";
import ProjectWidget from "../project-widget";

export default async function Page({
    params,
    searchParams,
}: {
    params: Promise<{ appId: string }>;
    searchParams: Promise<{ presentation?: string; hostOrigin?: string }>;
}) {
    const { appId } = await params;
    const { presentation, hostOrigin } = await searchParams;
    if (presentation === 'widget') {
        let origin: string | null = null;
        if (hostOrigin) {
            try {
                const url = new URL(hostOrigin);
                if (url.origin !== hostOrigin || !['https:', 'http:'].includes(url.protocol)) throw new Error();
                origin = url.origin;
            } catch {
                return <p role="alert">Invalid project assistant host.</p>;
            }
        }
        return (
            <div data-sentio-widget>
                <ProjectWidget key={appId} appId={appId} hostOrigin={origin} />
            </div>
        );
    }

    return (
        <App appId={appId} />
    );
}
