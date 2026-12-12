use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use chrono::{NaiveDate, SecondsFormat, Utc};
use serde_json::json;
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use crate::models::{Account, CreateAccount, StateResponse, Transaction, TransactionInput, UpdateAccount};

const ACCOUNT_COLUMNS: &str = "id, name, number, opening_balance_cents, archived, created_at";
const TRANSACTION_COLUMNS: &str = "id, date, type, from_account_id, to_account_id, from_name, to_name, category, amount_cents, note, created_at";

#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self { status, message: message.into() }
    }

    fn bad_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, message)
    }

    fn not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, message)
    }

    fn conflict(message: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, message)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.status, Json(json!({ "error": self.message }))).into_response()
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        tracing::error!(error = %error, "database error");
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "Internal server error.")
    }
}

type ApiResult<T> = Result<T, ApiError>;

pub fn router(pool: SqlitePool) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/state", get(state))
        .route("/api/accounts", post(create_account))
        .route("/api/accounts/{id}", patch(update_account).delete(delete_account))
        .route("/api/accounts/{id}/transactions", get(account_transactions))
        .route("/api/transactions", post(create_transaction))
        .route("/api/transactions/{id}", put(update_transaction).delete(delete_transaction))
        .with_state(pool)
}

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn empty_to_none(value: Option<String>) -> Option<String> {
    value.and_then(|value| {
        let trimmed = value.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    })
}

pub fn format_inr_minor(cents: i64) -> String {
    let negative = cents < 0;
    let absolute = cents.unsigned_abs();
    let rupees = absolute / 100;
    let paise = absolute % 100;
    let digits = rupees.to_string();
    let grouped = if digits.len() <= 3 {
        digits
    } else {
        let split = digits.len() - 3;
        let head = &digits[..split];
        let tail = &digits[split..];
        let mut parts: Vec<&str> = Vec::new();
        let mut end = head.len();
        while end > 2 {
            parts.push(&head[end - 2..end]);
            end -= 2;
        }
        parts.push(&head[..end]);
        parts.reverse();
        format!("{},{}", parts.join(","), tail)
    };
    let sign = if negative { "-" } else { "" };
    format!("{sign}₹{grouped}.{paise:02}")
}

async fn fetch_account(conn: &mut SqliteConnection, id: &str) -> Result<Option<Account>, sqlx::Error> {
    sqlx::query_as::<_, Account>(&format!("SELECT {ACCOUNT_COLUMNS} FROM accounts WHERE id = ?"))
        .bind(id)
        .fetch_optional(conn)
        .await
}

async fn fetch_transaction(conn: &mut SqliteConnection, id: &str) -> Result<Option<Transaction>, sqlx::Error> {
    sqlx::query_as::<_, Transaction>(&format!("SELECT {TRANSACTION_COLUMNS} FROM transactions WHERE id = ?"))
        .bind(id)
        .fetch_optional(conn)
        .await
}

async fn account_exists(conn: &mut SqliteConnection, id: &str) -> Result<bool, sqlx::Error> {
    let found: Option<String> = sqlx::query_scalar("SELECT id FROM accounts WHERE id = ?")
        .bind(id)
        .fetch_optional(conn)
        .await?;
    Ok(found.is_some())
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({ "status": "ok" }))
}

async fn state(State(pool): State<SqlitePool>) -> ApiResult<Json<StateResponse>> {
    let mut tx = pool.begin().await?;
    let accounts = sqlx::query_as::<_, Account>(&format!(
        "SELECT {ACCOUNT_COLUMNS} FROM accounts ORDER BY created_at, id"
    ))
    .fetch_all(&mut *tx)
    .await?;
    let transactions = sqlx::query_as::<_, Transaction>(&format!(
        "SELECT {TRANSACTION_COLUMNS} FROM transactions ORDER BY date, created_at, id"
    ))
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(StateResponse { accounts, transactions }))
}

async fn create_account(
    State(pool): State<SqlitePool>,
    Json(input): Json<CreateAccount>,
) -> ApiResult<(StatusCode, Json<Account>)> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(ApiError::bad_request("Name is required."));
    }
    let name_key = name.to_lowercase();
    let number = input.number.trim().to_string();
    let id = Uuid::new_v4().to_string();
    let created_at = now_iso();

    let mut tx = pool.begin().await?;
    let existing: Option<String> = sqlx::query_scalar("SELECT id FROM accounts WHERE name_key = ?")
        .bind(&name_key)
        .fetch_optional(&mut *tx)
        .await?;
    if existing.is_some() {
        return Err(ApiError::conflict("An account with this name already exists."));
    }
    sqlx::query(
        "INSERT INTO accounts (id, name, name_key, number, opening_balance_cents, archived, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
    )
    .bind(&id)
    .bind(&name)
    .bind(&name_key)
    .bind(&number)
    .bind(input.opening_balance_cents)
    .bind(&created_at)
    .execute(&mut *tx)
    .await?;
    let account = fetch_account(&mut tx, &id).await?.expect("inserted account");
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(account)))
}

async fn update_account(
    State(pool): State<SqlitePool>,
    Path(id): Path<String>,
    Json(input): Json<UpdateAccount>,
) -> ApiResult<Json<Account>> {
    let mut tx = pool.begin().await?;
    let existing = fetch_account(&mut *tx, &id)
        .await?
        .ok_or_else(|| ApiError::not_found("Account not found."))?;

    let name = match input.name {
        Some(value) => {
            let trimmed = value.trim().to_string();
            if trimmed.is_empty() {
                return Err(ApiError::bad_request("Name is required."));
            }
            trimmed
        }
        None => existing.name.clone(),
    };
    let name_key = name.to_lowercase();
    let duplicate: Option<String> =
        sqlx::query_scalar("SELECT id FROM accounts WHERE name_key = ? AND id != ?")
            .bind(&name_key)
            .bind(&id)
            .fetch_optional(&mut *tx)
            .await?;
    if duplicate.is_some() {
        return Err(ApiError::conflict("An account with this name already exists."));
    }

    let number = input.number.map(|value| value.trim().to_string()).unwrap_or(existing.number);
    let opening_balance_cents = input
        .opening_balance_cents
        .unwrap_or(existing.opening_balance_cents);
    let archived = input.archived.unwrap_or(existing.archived);

    sqlx::query("UPDATE accounts SET name = ?, name_key = ?, number = ?, opening_balance_cents = ?, archived = ? WHERE id = ?")
        .bind(&name)
        .bind(&name_key)
        .bind(&number)
        .bind(opening_balance_cents)
        .bind(archived)
        .bind(&id)
        .execute(&mut *tx)
        .await?;

    let account = fetch_account(&mut tx, &id).await?.expect("updated account");
    tx.commit().await?;
    Ok(Json(account))
}

async fn delete_account(
    State(pool): State<SqlitePool>,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    let mut tx = pool.begin().await?;
    if !account_exists(&mut *tx, &id).await? {
        return Err(ApiError::not_found("Account not found."));
    }
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM transactions WHERE from_account_id = ? OR to_account_id = ?",
    )
    .bind(&id)
    .bind(&id)
    .fetch_one(&mut *tx)
    .await?;
    if count > 0 {
        return Err(ApiError::conflict("Accounts with transaction history must be archived."));
    }
    sqlx::query("DELETE FROM accounts WHERE id = ?")
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn account_transactions(
    State(pool): State<SqlitePool>,
    Path(id): Path<String>,
) -> ApiResult<Json<Vec<Transaction>>> {
    let mut tx = pool.begin().await?;
    if !account_exists(&mut *tx, &id).await? {
        return Err(ApiError::not_found("Account not found."));
    }
    let transactions = sqlx::query_as::<_, Transaction>(&format!(
        "SELECT {TRANSACTION_COLUMNS} FROM transactions WHERE from_account_id = ? OR to_account_id = ? ORDER BY date DESC, created_at DESC, id DESC"
    ))
    .bind(&id)
    .bind(&id)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(transactions))
}

struct ValidatedTransaction {
    transaction_type: String,
    date: String,
    from_account_id: Option<String>,
    to_account_id: Option<String>,
    from_name: String,
    to_name: String,
    category: String,
    amount_cents: i64,
    note: String,
}

async fn validate_transaction(
    conn: &mut SqliteConnection,
    input: &TransactionInput,
    exclude_id: Option<&str>,
) -> ApiResult<ValidatedTransaction> {
    if input.transaction_type != "send" && input.transaction_type != "receive" {
        return Err(ApiError::bad_request("Invalid transaction type."));
    }

    let from_account_id = empty_to_none(input.from_account_id.clone());
    let to_account_id = empty_to_none(input.to_account_id.clone());
    let from = input.from.trim().to_string();
    let to = input.to.trim().to_string();
    let date = input.date.trim().to_string();
    let category = input.category.trim().to_string();
    let note = input.note.trim().to_string();

    if from_account_id.is_none() && from.is_empty() {
        return Err(ApiError::bad_request("Select a source account or enter a sender."));
    }
    if to_account_id.is_none() && to.is_empty() {
        return Err(ApiError::bad_request("Select a destination account or enter a receiver."));
    }
    if from_account_id.is_none() && to_account_id.is_none() {
        return Err(ApiError::bad_request("A transaction must belong to at least one account."));
    }
    if from_account_id.is_some() && from_account_id == to_account_id {
        return Err(ApiError::bad_request("Source and destination accounts must be different."));
    }
    if from_account_id.is_none()
        && to_account_id.is_none()
        && from.to_lowercase() == to.to_lowercase()
    {
        return Err(ApiError::bad_request("Sender and receiver must be different."));
    }
    if input.amount_cents <= 0 {
        return Err(ApiError::bad_request("Amount must be greater than zero."));
    }
    let valid_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map(|parsed| parsed.format("%Y-%m-%d").to_string() == date)
        .unwrap_or(false);
    if !valid_date {
        return Err(ApiError::bad_request("Enter a valid date."));
    }

    let mut source_name = None;
    if let Some(source_id) = &from_account_id {
        let name: Option<String> = sqlx::query_scalar("SELECT name FROM accounts WHERE id = ?")
            .bind(source_id)
            .fetch_optional(&mut *conn)
            .await?;
        match name {
            Some(name) => source_name = Some(name),
            None => return Err(ApiError::bad_request("The source account no longer exists.")),
        }
    }
    if let Some(destination_id) = &to_account_id {
        if !account_exists(&mut *conn, destination_id).await? {
            return Err(ApiError::bad_request("The destination account no longer exists."));
        }
    }

    if let Some(source_id) = &from_account_id {
        let mut query = String::from(
            "SELECT COALESCE((SELECT opening_balance_cents FROM accounts WHERE id = ?1), 0) \
             - COALESCE(SUM(CASE WHEN from_account_id = ?1 THEN amount_cents ELSE 0 END), 0) \
             + COALESCE(SUM(CASE WHEN to_account_id = ?1 THEN amount_cents ELSE 0 END), 0) \
             FROM transactions WHERE (from_account_id = ?1 OR to_account_id = ?1)",
        );
        if exclude_id.is_some() {
            query.push_str(" AND id != ?2");
        }
        let mut request = sqlx::query_scalar::<_, i64>(&query).bind(source_id);
        if let Some(exclude_id) = exclude_id {
            request = request.bind(exclude_id);
        }
        let available = request.fetch_one(&mut *conn).await?;
        if input.amount_cents > available {
            let name = source_name.as_deref().unwrap_or("");
            return Err(ApiError::bad_request(format!(
                "Insufficient balance in {name} — available {}.",
                format_inr_minor(available)
            )));
        }
    }

    Ok(ValidatedTransaction {
        transaction_type: input.transaction_type.clone(),
        date,
        from_name: if from_account_id.is_some() { String::new() } else { from },
        to_name: if to_account_id.is_some() { String::new() } else { to },
        from_account_id,
        to_account_id,
        category,
        amount_cents: input.amount_cents,
        note,
    })
}

async fn create_transaction(
    State(pool): State<SqlitePool>,
    Json(input): Json<TransactionInput>,
) -> ApiResult<(StatusCode, Json<Transaction>)> {
    let mut tx = pool.begin().await?;
    let validated = validate_transaction(&mut tx, &input, None).await?;
    let id = Uuid::new_v4().to_string();
    let created_at = now_iso();
    sqlx::query(
        "INSERT INTO transactions (id, date, type, from_account_id, to_account_id, from_name, to_name, category, amount_cents, note, created_at) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&validated.date)
    .bind(&validated.transaction_type)
    .bind(&validated.from_account_id)
    .bind(&validated.to_account_id)
    .bind(&validated.from_name)
    .bind(&validated.to_name)
    .bind(&validated.category)
    .bind(validated.amount_cents)
    .bind(&validated.note)
    .bind(&created_at)
    .execute(&mut *tx)
    .await?;
    let transaction = fetch_transaction(&mut tx, &id).await?.expect("inserted transaction");
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(transaction)))
}

async fn update_transaction(
    State(pool): State<SqlitePool>,
    Path(id): Path<String>,
    Json(input): Json<TransactionInput>,
) -> ApiResult<Json<Transaction>> {
    let mut tx = pool.begin().await?;
    if fetch_transaction(&mut *tx, &id).await?.is_none() {
        return Err(ApiError::not_found("Transaction not found."));
    }
    let validated = validate_transaction(&mut tx, &input, Some(&id)).await?;
    sqlx::query(
        "UPDATE transactions SET date = ?, type = ?, from_account_id = ?, to_account_id = ?, from_name = ?, to_name = ?, category = ?, amount_cents = ?, note = ? WHERE id = ?",
    )
    .bind(&validated.date)
    .bind(&validated.transaction_type)
    .bind(&validated.from_account_id)
    .bind(&validated.to_account_id)
    .bind(&validated.from_name)
    .bind(&validated.to_name)
    .bind(&validated.category)
    .bind(validated.amount_cents)
    .bind(&validated.note)
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    let transaction = fetch_transaction(&mut tx, &id).await?.expect("updated transaction");
    tx.commit().await?;
    Ok(Json(transaction))
}

async fn delete_transaction(
    State(pool): State<SqlitePool>,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    sqlx::query("DELETE FROM transactions WHERE id = ?")
        .bind(&id)
        .execute(&pool)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
