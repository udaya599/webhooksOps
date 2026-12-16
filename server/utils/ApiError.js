class ApiError extends Error {
  constructor(statusCode) {
    super();
    this.statusCode = statusCode;
  }
}

module.exports = ApiError;
