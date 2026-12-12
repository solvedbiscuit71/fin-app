use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use finapp_server::api::format_inr_minor;
use finapp_server::{api, db};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::SqlitePool;
use tower::ServiceExt;

async fn setup() -> (Router, SqlitePool) {
    let pool = db::connect(":memory:").await.expect("in-memory database");
    (api::router(pool.clone()), pool)
}

async fn call(app: &Router, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
    let builder = Request::builder().method(method).uri(uri);
    let request = match body {
        Some(body) => builder
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap(),
        None => builder.body(Body::empty()).unwrap(),
    };
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let value = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap()
    };
    (status, value)
}

async fn create_account(app: &Router, body: Value) -> Value {
    let (status, value) = call(app, "POST", "/api/accounts", Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "account creation failed: {value}");
    value
}

#[tokio::test]
async fn account_and_transaction_round_trip() {
    let (app, _pool) = setup().await;

    let cash = create_account(
        &app,
        json!({ "name": "Cash", "number": "", "openingBalanceCents": 100000 }),
    )
    .await;
    let bank = create_account(
        &app,
        json!({ "name": "Bank", "openingBalanceCents": 0 }),
    )
    .await;
    let cash_id = cash["id"].as_str().unwrap().to_string();
    let bank_id = bank["id"].as_str().unwrap().to_string();

    let (status, transaction) = call(
        &app,
        "POST",
        "/api/transactions",
        Some(json!({
            "type": "send",
            "date": "2026-12-12",
            "fromAccountId": cash_id,
            "toAccountId": bank_id,
            "category": "Transfer",
            "amountCents": 25000
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{transaction}");
    assert_eq!(transaction["type"], "send");
    assert_eq!(transaction["from"], "");
    assert_eq!(transaction["to"], "");
    assert_eq!(transaction["fromAccountId"], cash_id);

    let (status, state) = call(&app, "GET", "/api/state", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(state["accounts"].as_array().unwrap().len(), 2);
    assert_eq!(state["transactions"].as_array().unwrap().len(), 1);

    let (status, rows) = call(
        &app,
        "GET",
        &format!("/api/accounts/{cash_id}/transactions"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(rows.as_array().unwrap().len(), 1);

    let (status, archived) = call(
        &app,
        "PATCH",
        &format!("/api/accounts/{cash_id}"),
        Some(json!({ "archived": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(archived["archived"], true);

    let transaction_id = transaction["id"].as_str().unwrap();
    let (status, _) = call(
        &app,
        "DELETE",
        &format!("/api/transactions/{transaction_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, _) = call(&app, "DELETE", &format!("/api/accounts/{cash_id}"), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn rejects_invalid_transactions() {
    let (app, _pool) = setup().await;
    let cash = create_account(
        &app,
        json!({ "name": "Cash", "openingBalanceCents": 1000 }),
    )
    .await;
    let cash_id = cash["id"].as_str().unwrap().to_string();

    let (status, value) = call(
        &app,
        "POST",
        "/api/transactions",
        Some(json!({
            "type": "send",
            "date": "2026-12-12",
            "fromAccountId": cash_id,
            "to": "Shop",
            "amountCents": 2000
        })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        value["error"],
        "Insufficient balance in Cash — available ₹10.00."
    );

    let (status, value) = call(
        &app,
        "POST",
        "/api/transactions",
        Some(json!({
            "type": "send",
            "date": "2026-12-12",
            "fromAccountId": cash_id,
            "toAccountId": cash_id,
            "amountCents": 100
        })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        value["error"],
        "Source and destination accounts must be different."
    );

    let (status, value) = call(
        &app,
        "POST",
        "/api/transactions",
        Some(json!({
            "type": "send",
            "date": "2026-02-30",
            "fromAccountId": cash_id,
            "to": "Shop",
            "amountCents": 100
        })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(value["error"], "Enter a valid date.");
}

#[tokio::test]
async fn enforces_account_rules() {
    let (app, _pool) = setup().await;
    let cash = create_account(&app, json!({ "name": "Cash", "openingBalanceCents": 100000 })).await;
    let cash_id = cash["id"].as_str().unwrap().to_string();

    let (status, value) = call(&app, "POST", "/api/accounts", Some(json!({ "name": " cash " }))).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(value["error"], "An account with this name already exists.");

    let bank = create_account(&app, json!({ "name": "Bank" })).await;
    let bank_id = bank["id"].as_str().unwrap().to_string();

    let (status, value) = call(
        &app,
        "POST",
        "/api/transactions",
        Some(json!({
            "type": "send",
            "date": "2026-12-12",
            "fromAccountId": cash_id,
            "toAccountId": bank_id,
            "amountCents": 100
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{value}");

    let (status, value) = call(&app, "DELETE", &format!("/api/accounts/{cash_id}"), None).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        value["error"],
        "Accounts with transaction history must be archived."
    );

    let (status, value) = call(
        &app,
        "PATCH",
        &format!("/api/accounts/{cash_id}"),
        Some(json!({ "name": "Wallet" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{value}");
    assert_eq!(value["name"], "Wallet");

    let (status, value) = call(
        &app,
        "PATCH",
        &format!("/api/accounts/{cash_id}"),
        Some(json!({ "openingBalanceCents": 250000 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{value}");
    assert_eq!(value["openingBalanceCents"], 250000);

    let (_, state) = call(&app, "GET", "/api/state", None).await;
    assert_eq!(state["accounts"][0]["openingBalanceCents"], 250000);
}

#[tokio::test]
async fn file_database_persists_across_pool_reconnects() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("finapp.db");
    let path = path.to_str().unwrap();

    let pool: SqlitePool = db::connect(path).await.unwrap();
    let app = api::router(pool.clone());
    create_account(&app, json!({ "name": "Cash", "openingBalanceCents": 5000 })).await;
    pool.close().await;

    let pool = db::connect(path).await.unwrap();
    let app = api::router(pool.clone());
    let (status, state) = call(&app, "GET", "/api/state", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(state["accounts"].as_array().unwrap().len(), 1);
    assert_eq!(state["accounts"][0]["name"], "Cash");
}

#[test]
fn formats_indian_rupees() {
    assert_eq!(format_inr_minor(0), "₹0.00");
    assert_eq!(format_inr_minor(1000), "₹10.00");
    assert_eq!(format_inr_minor(100000), "₹1,000.00");
    assert_eq!(format_inr_minor(123456789), "₹12,34,567.89");
    assert_eq!(format_inr_minor(-100000), "-₹1,000.00");
}
