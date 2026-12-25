package model

// ShownError is a provider error written for the person, such as what the demo
// cannot do. It is shown as written even when it names Snowflake, where other
// errors that do are diagnostics and are replaced by a general message.
type ShownError struct {
	Message string
}

func (err ShownError) Error() string { return err.Message }
