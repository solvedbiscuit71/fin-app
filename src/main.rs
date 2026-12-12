use std::env;
use std::net::SocketAddr;

use axum::extract::Request;
use axum::http::header::CACHE_CONTROL;
use axum::http::HeaderValue;
use axum::middleware::{self, Next};
use axum::response::Response;
use tower_http::services::ServeDir;
use tracing_subscriber::EnvFilter;

async fn no_store(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("finapp_server=info")),
        )
        .init();

    let database = env::var("FINAPP_DB").unwrap_or_else(|_| "data/finapp.db".to_string());
    let pool = finapp_server::db::connect(&database).await?;

    let static_dir =
        env::var("FINAPP_STATIC_DIR").unwrap_or_else(|_| env!("CARGO_MANIFEST_DIR").to_string());
    let port: u16 = env::var("FINAPP_PORT")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(13014);

    let app = finapp_server::api::router(pool)
        .fallback_service(ServeDir::new(static_dir))
        .layer(middleware::from_fn(no_store));

    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(address).await?;
    tracing::info!("http://127.0.0.1:{port}/");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    Ok(())
}
