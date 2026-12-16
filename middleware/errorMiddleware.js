/**
 * Handles unmatched API routes with HTTP 404.
 */
export const notFound = (req, res, next) => {
  const error = new Error(`Route not found - ${req.originalUrl}`);
  error.statusCode = 404;
  next(error);
};

/**
 * Centralized Express error handler normalizing Mongoose and server errors.
 */
export const errorHandler = (err, _req, res, _next) => {
  let statusCode = err.statusCode || (res.statusCode >= 400 ? res.statusCode : 500);
  let message = err.message || "Internal server error";

  if (err.code === 11000) {
    statusCode = 409;
    const duplicateField = Object.keys(err.keyPattern || err.keyValue || {})[0];
    message = duplicateField
      ? `A record with this ${duplicateField} already exists`
      : "Duplicate field value already exists";
  } else if (err.name === "CastError") {
    statusCode = 400;
    message = `Invalid ${err.path || "resource"} identifier`;
  } else if (err.name === "ValidationError") {
    statusCode = 400;
    message = Object.values(err.errors)
      .map((item) => item.message)
      .join(", ");
  } else if (err.name === "MulterError") {
    statusCode = 400;
    if (err.code === "LIMIT_FILE_SIZE") {
      message = "File too large. Maximum allowed size is 5 MB per file.";
    } else if (err.code === "LIMIT_FILE_COUNT") {
      message = "Too many files. Maximum 3 attachments allowed.";
    } else {
      message = err.message || "File upload error.";
    }
  }

  res.status(statusCode).json({
    success: false,
    message,
  });
};
